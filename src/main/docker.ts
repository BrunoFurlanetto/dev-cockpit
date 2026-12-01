import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PassThrough, type Readable } from 'node:stream'
import Docker from 'dockerode'
import type { WebContents } from 'electron'
import {
  IPC,
  type ContainerAction,
  type ContainerInfo,
  type ContainerStats,
  type DockerEngineStatus,
  type DockerLogLine,
  type DockerSummary,
  type ProjectDockerSummary,
  type ProjectInfo
} from '@shared/ipc'
import { composeProjectName } from './projects'

/**
 * Acesso ao Docker Engine. Containers pertencem a um projeto pelo label
 * `com.docker.compose.project.working_dir` (pasta do projeto) ou, como
 * reserva, por `com.docker.compose.project` (nome do projeto compose).
 */

const PIPES = ['//./pipe/docker_engine', '//./pipe/dockerDesktopLinuxEngine']
const PING_MS = 5_000
const POLL_MS = 15_000
const LOG_TAIL = 50
const LOG_FLUSH_MS = 200

interface KnownProject {
  id: string
  path: string
  composeName: string
  hasCompose: boolean
}

let client: Docker | null = null
let pipeIndex = 0
let engine: DockerEngineStatus = { up: false, version: null, platform: null, desktopAvailable: false }
let projects: KnownProject[] = []
let containers: Docker.ContainerInfo[] = []
let lastSummaryJson = ''
let notify: ((s: DockerSummary) => void) | null = null
let eventsStream: Readable | null = null
let pingTimer: NodeJS.Timeout | null = null
let pollTimer: NodeJS.Timeout | null = null
let refreshTimer: NodeJS.Timeout | null = null

function desktopExe(): string | null {
  const base = process.env['ProgramFiles'] ?? 'C:\\Program Files'
  const exe = join(base, 'Docker', 'Docker', 'Docker Desktop.exe')
  return existsSync(exe) ? exe : null
}

function makeClient(): Docker {
  // DOCKER_HOST, se definido, tem precedência (o docker-modem lê sozinho).
  if (process.env['DOCKER_HOST']) return new Docker()
  return new Docker({ socketPath: PIPES[pipeIndex] })
}

function norm(p: string): string {
  return resolve(p).replace(/[\\/]+$/, '').toLowerCase()
}

function projectOf(c: Docker.ContainerInfo): KnownProject | undefined {
  const labels = c.Labels ?? {}
  const wd = labels['com.docker.compose.project.working_dir']
  if (wd) {
    const n = norm(wd)
    const byPath = projects.find((p) => norm(p.path) === n)
    if (byPath) return byPath
  }
  const name = labels['com.docker.compose.project']
  return name ? projects.find((p) => p.composeName === name) : undefined
}

function toInfo(c: Docker.ContainerInfo): ContainerInfo {
  const labels = c.Labels ?? {}
  const ports = [
    ...new Set(
      (c.Ports ?? [])
        .filter((p) => p.PublicPort)
        .map((p) => `${p.PublicPort}→${p.PrivatePort}${p.Type === 'udp' ? '/udp' : ''}`)
    )
  ]
  return {
    id: c.Id,
    name: (c.Names?.[0] ?? c.Id.slice(0, 12)).replace(/^\//, ''),
    service: labels['com.docker.compose.service'] ?? null,
    image: c.Image,
    state: c.State,
    status: c.Status,
    ports
  }
}

export function buildSummary(): DockerSummary {
  const map: Record<string, ProjectDockerSummary> = {}
  for (const p of projects) if (p.hasCompose) map[p.id] = { hasCompose: true, running: 0, total: 0 }
  if (engine.up) {
    for (const c of containers) {
      const p = projectOf(c)
      if (!p) continue
      const entry = (map[p.id] ??= { hasCompose: p.hasCompose, running: 0, total: 0 })
      entry.total++
      if (c.State === 'running') entry.running++
    }
  }
  return { engine, projects: map }
}

function emitIfChanged(force = false): void {
  const s = buildSummary()
  const json = JSON.stringify(s)
  if (force || json !== lastSummaryJson) {
    lastSummaryJson = json
    notify?.(s)
  }
}

async function refreshContainers(): Promise<void> {
  if (!client || !engine.up) return
  try {
    containers = await client.listContainers({ all: true })
    emitIfChanged()
  } catch {
    /* o ping vai detectar a queda */
  }
}

function scheduleRefresh(): void {
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => void refreshContainers(), 400)
}

async function startEvents(): Promise<void> {
  if (!client || eventsStream) return
  try {
    const stream = (await client.getEvents({ filters: { type: ['container'] } })) as unknown as Readable
    eventsStream = stream
    stream.on('data', () => {
      scheduleRefresh()
      for (const sub of logSubs.values()) sub.resync()
    })
    const end = (): void => {
      if (eventsStream === stream) eventsStream = null
    }
    stream.on('end', end)
    stream.on('error', end)
    stream.on('close', end)
  } catch {
    eventsStream = null
  }
}

function stopEvents(): void {
  const s = eventsStream
  eventsStream = null
  try {
    s?.destroy()
  } catch {
    /* ignore */
  }
}

async function ping(): Promise<void> {
  const desktopAvailable = desktopExe() !== null
  client ??= makeClient()
  try {
    await client.ping()
    if (!engine.up) {
      const v = (await client.version()) as Docker.DockerVersion & { KernelVersion?: string }
      const major = v.Version?.split('.')[0] ?? null
      const platform = /wsl2/i.test(v.KernelVersion ?? '') ? 'WSL2' : (v.Os ?? null)
      engine = { up: true, version: major, platform, desktopAvailable }
      await refreshContainers()
      await startEvents()
      emitIfChanged(true)
      for (const sub of logSubs.values()) sub.resync()
    } else if (!eventsStream) {
      await startEvents()
    }
  } catch {
    const wasUp = engine.up
    engine = { up: false, version: null, platform: null, desktopAvailable }
    containers = []
    stopEvents()
    for (const sub of logSubs.values()) sub.detachAll()
    // Alterna entre os pipes conhecidos na próxima tentativa.
    if (!process.env['DOCKER_HOST']) {
      pipeIndex = (pipeIndex + 1) % PIPES.length
      client = makeClient()
    }
    if (wasUp || lastSummaryJson === '') emitIfChanged(true)
  }
}

export function startDocker(onChange: (s: DockerSummary) => void): void {
  notify = onChange
  void ping()
  pingTimer ??= setInterval(() => void ping(), PING_MS)
  pollTimer ??= setInterval(() => void refreshContainers(), POLL_MS)
}

export function stopDocker(): void {
  if (pingTimer) clearInterval(pingTimer)
  if (pollTimer) clearInterval(pollTimer)
  pingTimer = pollTimer = null
  stopEvents()
  for (const sub of logSubs.values()) sub.detachAll()
  logSubs.clear()
}

/** Atualiza a lista de projetos conhecidos (chamado sempre que a home lê a pasta). */
export async function setKnownProjects(list: ProjectInfo[]): Promise<void> {
  projects = await Promise.all(
    list.map(async (p) => ({
      id: p.id,
      path: p.path,
      hasCompose: p.composeFile !== null,
      composeName: await composeProjectName(p.path, p.name, p.composeFile)
    }))
  )
  emitIfChanged()
}

export function getSummary(): DockerSummary {
  return buildSummary()
}

function projectContainers(projectId: string): Docker.ContainerInfo[] {
  if (!engine.up) return []
  return containers.filter((c) => projectOf(c)?.id === projectId)
}

export async function listProjectContainers(projectId: string): Promise<ContainerInfo[]> {
  await refreshContainers()
  return projectContainers(projectId)
    .map(toInfo)
    .sort((a, b) => (a.service ?? a.name).localeCompare(b.service ?? b.name))
}

interface RawStats {
  cpu_stats?: { cpu_usage?: { total_usage?: number; percpu_usage?: number[] }; system_cpu_usage?: number; online_cpus?: number }
  precpu_stats?: { cpu_usage?: { total_usage?: number }; system_cpu_usage?: number }
  memory_stats?: { usage?: number; limit?: number; stats?: { inactive_file?: number; cache?: number } }
}

export async function projectStats(projectId: string): Promise<ContainerStats[]> {
  if (!client || !engine.up) return []
  const running = projectContainers(projectId).filter((c) => c.State === 'running')
  const results = await Promise.all(
    running.map(async (c): Promise<ContainerStats | null> => {
      try {
        const s = (await client!.getContainer(c.Id).stats({ stream: false })) as unknown as RawStats
        const cpuDelta = (s.cpu_stats?.cpu_usage?.total_usage ?? 0) - (s.precpu_stats?.cpu_usage?.total_usage ?? 0)
        const sysDelta = (s.cpu_stats?.system_cpu_usage ?? 0) - (s.precpu_stats?.system_cpu_usage ?? 0)
        const cpus = s.cpu_stats?.online_cpus ?? s.cpu_stats?.cpu_usage?.percpu_usage?.length ?? 1
        const cpu = cpuDelta > 0 && sysDelta > 0 ? (cpuDelta / sysDelta) * cpus * 100 : 0
        const cache = s.memory_stats?.stats?.inactive_file ?? s.memory_stats?.stats?.cache ?? 0
        const memUsage = Math.max(0, (s.memory_stats?.usage ?? 0) - cache)
        return { id: c.Id, cpu, memUsage, memLimit: s.memory_stats?.limit ?? 0 }
      } catch {
        return null
      }
    })
  )
  return results.filter((r): r is ContainerStats => r !== null)
}

export async function containerAction(projectId: string, containerId: string, action: ContainerAction): Promise<void> {
  if (!client || !engine.up) throw new Error('Docker Engine não está rodando')
  // Só age em containers do próprio projeto.
  const c = projectContainers(projectId).find((x) => x.Id === containerId)
  if (!c) throw new Error('Container não pertence a este projeto')
  const ct = client.getContainer(containerId)
  if (action === 'start') await ct.start()
  else if (action === 'stop') await ct.stop()
  else if (action === 'restart') await ct.restart()
  else throw new Error('Ação inválida')
  scheduleRefresh()
}

export function startDockerDesktop(): boolean {
  const exe = desktopExe()
  if (!exe) return false
  const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: false })
  child.unref()
  return true
}

// ---------- Logs ao vivo ----------

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g
const TS_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z\s/

class LogSubscription {
  private streams = new Map<string, Readable>()
  private pending: DockerLogLine[] = []
  private flushTimer: NodeJS.Timeout | null = null
  owners = new Set<WebContents>()

  constructor(private projectId: string) {}

  /** Garante um stream para cada container rodando do projeto. */
  resync(): void {
    if (!client || !engine.up) return
    // Pequeno atraso: deixa o refresh de containers concluir antes.
    setTimeout(() => {
      const running = projectContainers(this.projectId).filter((c) => c.State === 'running')
      const ids = new Set(running.map((c) => c.Id))
      for (const [id, s] of this.streams) {
        if (!ids.has(id)) {
          s.destroy()
          this.streams.delete(id)
        }
      }
      for (const c of running) if (!this.streams.has(c.Id)) void this.attach(c)
    }, 600)
  }

  private async attach(c: Docker.ContainerInfo): Promise<void> {
    if (!client) return
    const name = toInfo(c).service ?? toInfo(c).name
    this.streams.set(c.Id, new PassThrough()) // reserva enquanto conecta
    try {
      const ct = client.getContainer(c.Id)
      const info = await ct.inspect()
      const raw = (await ct.logs({
        follow: true,
        stdout: true,
        stderr: true,
        tail: LOG_TAIL,
        timestamps: true
      })) as unknown as Readable
      if (!this.streams.has(c.Id)) {
        raw.destroy()
        return
      }
      this.streams.set(c.Id, raw)
      const push = (stream: 'out' | 'err') => {
        let carry = ''
        return (chunk: Buffer): void => {
          const text = carry + chunk.toString('utf8')
          const lines = text.split(/\r?\n/)
          carry = lines.pop() ?? ''
          for (const l of lines) {
            const clean = l.replace(TS_PREFIX, '').replace(ANSI, '').replace(/\r/g, '')
            if (clean.trim()) this.pending.push({ containerId: c.Id, name, text: clean, stream })
          }
          this.scheduleFlush()
        }
      }
      if (info.Config?.Tty) {
        raw.on('data', push('out'))
      } else {
        const out = new PassThrough()
        const err = new PassThrough()
        out.on('data', push('out'))
        err.on('data', push('err'))
        client.modem.demuxStream(raw, out, err)
        raw.on('end', () => {
          out.end()
          err.end()
        })
      }
      raw.on('end', () => this.streams.delete(c.Id))
      raw.on('error', () => this.streams.delete(c.Id))
    } catch {
      this.streams.delete(c.Id)
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      const lines = this.pending.splice(0, this.pending.length).slice(-500)
      if (!lines.length) return
      for (const o of this.owners) if (!o.isDestroyed()) o.send(IPC.dockerLogs, this.projectId, lines)
    }, LOG_FLUSH_MS)
  }

  detachAll(): void {
    for (const s of this.streams.values()) {
      try {
        s.destroy()
      } catch {
        /* ignore */
      }
    }
    this.streams.clear()
  }
}

const logSubs = new Map<string, LogSubscription>()

export function subscribeLogs(projectId: string, owner: WebContents): void {
  let sub = logSubs.get(projectId)
  if (!sub) {
    sub = new LogSubscription(projectId)
    logSubs.set(projectId, sub)
  }
  if (!sub.owners.has(owner)) {
    sub.owners.add(owner)
    owner.once('destroyed', () => unsubscribeLogs(projectId, owner))
  }
  sub.resync()
}

export function unsubscribeLogs(projectId: string, owner: WebContents): void {
  const sub = logSubs.get(projectId)
  if (!sub) return
  sub.owners.delete(owner)
  if (sub.owners.size === 0) {
    sub.detachAll()
    logSubs.delete(projectId)
  }
}

/** Container rodando que publica esta porta: "serviço (projeto)". */
export function containerForPort(port: number): string | null {
  if (!engine.up || !Number.isInteger(port)) return null
  const c = containers.find((x) => x.State === 'running' && (x.Ports ?? []).some((p) => p.PublicPort === port))
  if (!c) return null
  const info = toInfo(c)
  const project = c.Labels?.['com.docker.compose.project']
  return `${info.service ?? info.name}${project ? ` (${project})` : ''}`
}
