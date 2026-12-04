import { spawn } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { GraphStatus } from '@shared/ipc'
import { addExcludeLine, commonGitDir, indexPlan, killTreeCommand, mcpConfigJson, parseGitdirFile, READY_MARKER } from './codegraphCore'

/**
 * Grafo do codebase via CodeGraph: detecta o CLI, indexa o projeto ao abrir
 * (índice em `.codegraph/`, ignorado via `.git/info/exclude`) e grava a
 * configuração MCP que `claudeArgs()` injeta nas sessões.
 *
 * O próprio CodeGraph mantém um daemon por projeto e se atualiza sozinho;
 * o cockpit não roda `codegraph install`, `unlock` nem define CODEGRAPH_NO_DAEMON.
 */

const VERSION_TIMEOUT_MS = 10_000
const INDEX_TIMEOUT_MS = 15 * 60_000

let available: boolean | null = null
/** Checagem `--version` em andamento (compartilhada: boot, status e sessões esperam a mesma). */
let checking: Promise<boolean> | null = null
let mcpPath = ''
const statuses = new Map<string, GraphStatus>()
const indexing = new Set<string>()
let notify: ((s: GraphStatus) => void) | null = null

interface RunResult {
  code: number | null
  output: string
}

/** Roda o CLI com argumentos fixos (nunca entrada do usuário). No Windows passa pelo shell para achar o shim .cmd. */
function run(args: string[], cwd: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    let output = ''
    let done = false
    // stdin fechado: nenhum prompt do CLI fica esperando resposta.
    const child = spawn('codegraph', args, { cwd, shell: process.platform === 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const finish = (code: number | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ code, output: output.slice(-4000) })
    }
    const timer = setTimeout(() => {
      const tree = child.pid ? killTreeCommand(child.pid, process.platform) : null
      if (tree) spawn(tree[0], tree[1], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill())
      else child.kill()
      finish(null)
    }, timeoutMs)
    child.stdout?.on('data', (d: Buffer) => (output += d.toString()))
    child.stderr?.on('data', (d: Buffer) => (output += d.toString()))
    child.on('error', () => finish(-1))
    child.on('close', (code) => finish(code))
  })
}

function setStatus(s: GraphStatus): GraphStatus {
  statuses.set(s.projectId, s)
  notify?.(s)
  return s
}

function lastLine(text: string): string {
  const lines = text.trim().split(/\r?\n/).filter(Boolean)
  return lines[lines.length - 1]?.slice(0, 300) ?? ''
}

export async function initCodegraph(onChange: (s: GraphStatus) => void): Promise<void> {
  notify = onChange
  mcpPath = join(app.getPath('userData'), 'cockpit-mcp.json')
  const json = process.platform === 'win32' ? mcpConfigJson('cmd', ['/c', 'codegraph']) : mcpConfigJson('codegraph')
  await fs.writeFile(mcpPath, json, 'utf8')
  // Sem await: a janela não espera o `codegraph --version` (até 10 s).
  void codegraphAvailable(true)
}

export function codegraphAvailable(refresh = false): Promise<boolean> {
  if (checking) return checking
  if (available !== null && !refresh) return Promise.resolve(available)
  checking = run(['--version'], app.getPath('userData'), VERSION_TIMEOUT_MS)
    .then((r) => (available = r.code === 0))
    .catch(() => (available = false))
    .finally(() => (checking = null))
  return checking
}

/** Caminho do JSON MCP se o CLI existe e o projeto tem índice pronto; senão null (sessão abre sem grafo). */
export function mcpConfigPathFor(cwd: string): string | null {
  if (!available || !mcpPath || indexing.has(cwd)) return null
  return existsSync(join(cwd, '.codegraph', READY_MARKER)) ? mcpPath : null
}

export function graphStatus(projectId: string): GraphStatus {
  return statuses.get(projectId) ?? { projectId, state: available ? 'ready' : 'not-installed' }
}

/** Diretório git onde fica `info/exclude`; worktree e submódulo têm `.git` como arquivo. Null se não resolver. */
async function excludeGitDir(cwd: string): Promise<string | null> {
  const dotGit = join(cwd, '.git')
  const stat = await fs.stat(dotGit).catch(() => null)
  if (!stat) return null
  if (stat.isDirectory()) return dotGit
  const gitDir = parseGitdirFile(await fs.readFile(dotGit, 'utf8'), cwd)
  if (!gitDir || !existsSync(gitDir)) return null
  const commondir = await fs.readFile(join(gitDir, 'commondir'), 'utf8').catch(() => null)
  return commonGitDir(gitDir, commondir)
}

async function ensureExclude(cwd: string): Promise<void> {
  const gitDir = await excludeGitDir(cwd)
  if (!gitDir) return
  const file = join(gitDir, 'info', 'exclude')
  let text = ''
  try {
    text = await fs.readFile(file, 'utf8')
  } catch {
    await fs.mkdir(join(gitDir, 'info'), { recursive: true })
  }
  const next = addExcludeLine(text, '.codegraph/')
  if (next !== null) await fs.writeFile(file, next, 'utf8')
}

async function runIndex(projectId: string, cwd: string, args: string[]): Promise<GraphStatus> {
  indexing.add(cwd)
  setStatus({ projectId, state: 'indexing' })
  try {
    const r = await run(args, cwd, INDEX_TIMEOUT_MS)
    if (r.code === 0) {
      await fs.writeFile(join(cwd, '.codegraph', READY_MARKER), new Date().toISOString(), 'utf8').catch(() => undefined)
      return setStatus({ projectId, state: 'ready' })
    }
    const message = r.code === null ? 'tempo esgotado ao indexar' : lastLine(r.output) || `codegraph saiu com código ${r.code}`
    return setStatus({ projectId, state: 'error', message })
  } finally {
    indexing.delete(cwd)
  }
}

/** Ao abrir um projeto com git: cria o índice na primeira vez. */
export async function ensureIndex(projectId: string, cwd: string): Promise<GraphStatus> {
  // Sem CLI na última checagem: verifica de novo (pode ter sido instalado agora).
  if (!(await codegraphAvailable(available !== true))) return setStatus({ projectId, state: 'not-installed' })
  if (!existsSync(join(cwd, '.git'))) return setStatus({ projectId, state: 'error', message: 'projeto sem git' })
  if (indexing.has(cwd)) return graphStatus(projectId)
  const plan = indexPlan(existsSync(join(cwd, '.codegraph')), existsSync(join(cwd, '.codegraph', READY_MARKER)))
  if (!plan) return setStatus({ projectId, state: 'ready' })
  // Sem exclude o índice segue: o `init` já grava `.codegraph/.gitignore`.
  await ensureExclude(cwd).catch(() => undefined)
  return runIndex(projectId, cwd, plan)
}

/** Reindexação completa; se o índice estiver travado por outra sessão, mostra a mensagem do CodeGraph. */
export async function reindex(projectId: string, cwd: string): Promise<GraphStatus> {
  if (!(await codegraphAvailable(true))) return setStatus({ projectId, state: 'not-installed' })
  if (indexing.has(cwd)) return graphStatus(projectId)
  return runIndex(projectId, cwd, ['index'])
}
