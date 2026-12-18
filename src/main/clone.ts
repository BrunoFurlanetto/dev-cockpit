import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { CloneProgress, CloneResult } from '@shared/ipc'
import type { CloneTarget } from '@shared/cloneLink'
import { cloneErrorMessage, parseCloneProgress } from './cloneCore'

/**
 * Clona um repositório para a pasta de projetos. O git escreve numa pasta
 * temporária com ponto (invisível na Home), renomeada só quando termina: um
 * clone incompleto nunca aparece como projeto.
 */

const TMP_PREFIX = '.cockpit-clone-'
const STALE_MS = 24 * 3600_000
const MAX_STDERR = 16 * 1024

interface Job {
  canceled: boolean
  child: ChildProcess | null
}
let job: Job | null = null

function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return
  // No Windows o git abre processos filhos que sobrevivem a um kill simples e seguram os arquivos.
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill())
  } else child.kill()
}

export const cloneBusy = (): boolean => job !== null

export function cancelClone(): void {
  if (!job) return
  job.canceled = true
  if (job.child) killTree(job.child)
}

const removeDir = (dir: string): Promise<void> =>
  fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => undefined)

/** Restos de um clone interrompido pelo fechamento do app. */
async function removeStale(projectsDir: string): Promise<void> {
  for (const name of await fs.readdir(projectsDir)) {
    if (!name.startsWith(TMP_PREFIX)) continue
    const dir = join(projectsDir, name)
    const stat = await fs.stat(dir).catch(() => null)
    if (stat && Date.now() - stat.mtimeMs > STALE_MS) await removeDir(dir)
  }
}

/** Antivírus e indexador podem segurar arquivos recém-criados por um instante. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(from, to)
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? ''
      if (attempt >= 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw e
      await new Promise((r) => setTimeout(r, 200))
    }
  }
}

function runClone(current: Job, cwd: string, url: string, dest: string, onProgress: (p: CloneProgress) => void): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    let stderr = ''
    let last = ''
    const child = spawn('git', ['clone', '--progress', '--', url, dest], {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      // Sem prompt no terminal (não há terminal); a janela de login do GCM continua permitida.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
    })
    current.child = child
    child.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString('utf8')).slice(-MAX_STDERR)
      const p = parseCloneProgress(stderr)
      const key = p ? `${p.phase}${p.percent}` : ''
      if (p && key !== last) {
        last = key
        onProgress(p)
      }
    })
    child.on('error', (e) => resolve({ code: -1, stderr: String(e) }))
    child.on('close', (code) => resolve({ code, stderr }))
  })
}

export async function cloneRepo(projectsDir: string, target: CloneTarget, onProgress: (p: CloneProgress) => void): Promise<CloneResult> {
  const fail = (message: string, canceled = false): CloneResult => ({ ok: false, canceled, message })
  if (job) return fail('Já há um clone em andamento.')
  if (target.repo.startsWith('.')) return fail('Repositórios com nome iniciado por ponto não aparecem no cockpit.')
  const current: Job = { canceled: false, child: null }
  job = current
  const tmp = join(projectsDir, TMP_PREFIX + randomUUID().slice(0, 8))
  const dest = join(projectsDir, target.repo)
  const exists = (): Promise<boolean> => fs.access(dest).then(() => true, () => false)
  try {
    const dir = projectsDir ? await fs.stat(projectsDir).catch(() => null) : null
    if (!dir?.isDirectory()) return fail('A pasta de projetos não existe ou não pôde ser lida.')
    if (await exists()) return fail(`Já existe uma pasta "${target.repo}" nos seus projetos.`)
    await removeStale(projectsDir)
    if (current.canceled) return fail('Clone cancelado.', true)

    const r = await runClone(current, projectsDir, target.url, tmp, onProgress)
    if (current.canceled) return fail('Clone cancelado.', true)
    if (r.code !== 0) return fail(cloneErrorMessage(r.stderr))
    if (await exists()) return fail(`Já existe uma pasta "${target.repo}" nos seus projetos.`)
    await renameWithRetry(tmp, dest)
    return { ok: true, projectId: target.repo }
  } catch (e) {
    return fail(`Falha ao clonar: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    await removeDir(tmp)
    job = null
  }
}
