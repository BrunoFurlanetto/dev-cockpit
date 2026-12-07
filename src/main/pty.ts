import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import * as nodePty from '@lydell/node-pty'
import type { WebContents } from 'electron'
import { IPC, type SessionKind } from '@shared/ipc'

interface Session {
  pty: nodePty.IPty
  owner: WebContents
}

const sessions = new Map<string, Session>()

let cachedShell: string | null = null

/** Prefere PowerShell 7 (pwsh); cai para o Windows PowerShell. */
function resolveShell(): string {
  if (cachedShell) return cachedShell
  try {
    const out = execFileSync('where.exe', ['pwsh.exe'], { encoding: 'utf8', windowsHide: true })
    const first = out.split(/\r?\n/).find((l) => l.trim() && existsSync(l.trim()))
    if (first) {
      cachedShell = first.trim()
      return cachedShell
    }
  } catch {
    /* pwsh não encontrado */
  }
  cachedShell = 'powershell.exe'
  return cachedShell
}

export function resolveShellPath(): string {
  return resolveShell()
}

export function shellName(): string {
  return /pwsh/i.test(resolveShell()) ? 'pwsh' : 'powershell'
}

export interface SpawnOptions {
  kind: SessionKind
  cwd: string
  cols: number
  rows: number
  /** Comando executado dentro do shell (sessões 'claude' e 'command'). */
  command?: string
  owner: WebContents
  /** Links abrem no navegador do cockpit: o Claude Code não trata cliques (o xterm trata). */
  cockpitLinks?: boolean
  /** Avisar URL local na saída (padrão: só sessões 'command'). Desligado no SSH: o localhost é o remoto. */
  detectUrls?: boolean
  onOutput?: (data: string) => void
  onExit?: (exitCode: number) => void
}

export function spawnSession(opts: SpawnOptions): string {
  const shell = resolveShell()
  // Claude roda com -NoExit: ao sair (ou se falhar), o terminal continua
  // utilizável na mesma pasta. Comandos rodam sem -NoExit, para o fim do
  // processo marcar a aba como parada.
  const args =
    opts.kind === 'claude' && opts.command
      ? ['-NoLogo', '-NoExit', '-Command', opts.command]
      : opts.kind === 'command' && opts.command
        ? ['-NoLogo', '-Command', opts.command]
        : ['-NoLogo']

  const env = { ...process.env } as Record<string, string>
  env.COLORTERM = 'truecolor'
  env.TERM_PROGRAM = 'dev-cockpit'
  // No modo fullscreen o Claude Code captura o mouse e abre os links ele mesmo (navegador do
  // sistema). Com os cliques desligados nele, o clique chega ao xterm e o link abre pelo cockpit;
  // a roda do mouse continua com o Claude. Respeita um valor já definido pelo usuário.
  if (opts.kind === 'claude' && opts.cockpitLinks && env.CLAUDE_CODE_DISABLE_MOUSE_CLICKS === undefined) {
    env.CLAUDE_CODE_DISABLE_MOUSE_CLICKS = '1'
  }

  const pty = nodePty.spawn(shell, args, {
    name: 'xterm-256color',
    cols: Math.max(2, Math.floor(opts.cols) || 80),
    rows: Math.max(2, Math.floor(opts.rows) || 24),
    cwd: opts.cwd,
    env
  })

  const id = randomUUID()
  sessions.set(id, { pty, owner: opts.owner })

  const detectUrl = (opts.detectUrls ?? opts.kind === 'command') ? urlDetector((url) => {
    if (!opts.owner.isDestroyed()) opts.owner.send(IPC.ptyUrl, id, url)
  }) : null

  pty.onData((data) => {
    if (!opts.owner.isDestroyed()) opts.owner.send(IPC.ptyData, id, data)
    detectUrl?.(data)
    opts.onOutput?.(data)
  })
  pty.onExit(({ exitCode }) => {
    sessions.delete(id)
    opts.onExit?.(exitCode)
    if (!opts.owner.isDestroyed()) opts.owner.send(IPC.ptyExit, { id, exitCode })
  })

  return id
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g
const LOCAL_URL = /\b(https?):\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::(\d{2,5}))?(\/[^\s'"<>]*)?/i

/** Procura a primeira URL local na saída (servidor de desenvolvimento ouvindo). */
function urlDetector(onUrl: (url: string) => void): (data: string) => void {
  let tail = ''
  const seen = new Set<string>()
  return (data) => {
    const text = (tail + data).replace(ANSI, '')
    tail = text.slice(-300)
    const m = text.match(LOCAL_URL)
    if (!m || !m[3]) return
    const url = `${m[1].toLowerCase()}://localhost:${m[3]}/`
    if (seen.has(url)) return
    seen.add(url)
    onUrl(url)
  }
}

export function writeSession(id: string, data: string): void {
  sessions.get(id)?.pty.write(data)
}

export function resizeSession(id: string, cols: number, rows: number): void {
  const s = sessions.get(id)
  if (!s) return
  try {
    s.pty.resize(Math.max(2, Math.floor(cols)), Math.max(2, Math.floor(rows)))
  } catch {
    /* pty já encerrado */
  }
}

export function killSession(id: string): void {
  const s = sessions.get(id)
  if (!s) return
  sessions.delete(id)
  try {
    s.pty.kill()
  } catch {
    /* já encerrado */
  }
}

export function killAll(): void {
  for (const id of [...sessions.keys()]) killSession(id)
}
