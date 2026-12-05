import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { app } from 'electron'
import type { ClaudeSessionState, ClaudeState } from '@shared/ipc'
import { mcpConfigPathFor } from './codegraph'
import { psQuote } from './codegraphCore'

/**
 * Recebe os hooks do Claude Code (SessionStart, UserPromptSubmit, Stop,
 * Notification) num endpoint HTTP local (só 127.0.0.1, com token por
 * execução) e mantém o estado de cada sessão, identificada pelo
 * `--session-id` que o cockpit atribui a cada aba.
 *
 * Os hooks são carregados por `claude --settings <arquivo>`: as configurações
 * do usuário e dos projetos não são alteradas.
 */

const MAX_BODY = 1024 * 1024
/** Reserva para sessões sem hooks: tempo sem saída depois de uma resposta. */
const IDLE_FALLBACK_MS = 6_000
const IDLE_MIN_OUTPUT = 400

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface Tracked extends ClaudeSessionState {
  /** Algum hook já chegou para esta sessão (desliga a reserva por inatividade). */
  hooked: boolean
  /** O usuário já digitou algo (a reserva só vale depois disso). */
  inputSeen: boolean
  outputSinceInput: number
  lastOutput: number
}

let server: Server | null = null
let port = 0
let token = ''
let settingsPath = ''
const sessions = new Map<string, Tracked>()
let notify: ((s: ClaudeSessionState) => void) | null = null
let idleTimer: NodeJS.Timeout | null = null
let onModel: ((modelId: string) => void) | null = null

/** Modelo ativo visto numa sessão (SessionStart.model ou PostModelSwitch.to_model). */
export function onModelSeen(cb: (modelId: string) => void): void {
  onModel = cb
}

export function isSessionId(v: unknown): v is string {
  return typeof v === 'string' && UUID.test(v)
}

function publicState(t: Tracked): ClaudeSessionState {
  return { sessionId: t.sessionId, state: t.state, ready: t.ready, hadPrompt: t.hadPrompt, notificationType: t.notificationType, hooked: t.hooked }
}

function track(sessionId: string): Tracked {
  let t = sessions.get(sessionId)
  if (!t) {
    t = {
      sessionId,
      state: 'starting',
      ready: false,
      hadPrompt: false,
      notificationType: null,
      hooked: false,
      inputSeen: false,
      outputSinceInput: 0,
      lastOutput: 0
    }
    sessions.set(sessionId, t)
  }
  return t
}

function setState(t: Tracked, state: ClaudeState, extra: Partial<Tracked> = {}): void {
  const before = JSON.stringify(publicState(t))
  Object.assign(t, extra, { state })
  if (JSON.stringify(publicState(t)) !== before) notify?.(publicState(t))
}

function handleHook(payload: Record<string, unknown>): void {
  const sessionId = payload['session_id']
  const event = payload['hook_event_name']
  if (!isSessionId(sessionId) || typeof event !== 'string') return
  const t = track(sessionId)
  t.hooked = true
  const model = event === 'SessionStart' ? payload['model'] : event === 'PostModelSwitch' ? payload['to_model'] : undefined
  if (typeof model === 'string' && model.length < 100) onModel?.(model)
  switch (event) {
    case 'SessionStart':
      setState(t, t.state === 'starting' ? 'idle' : t.state, { ready: true })
      break
    case 'UserPromptSubmit':
      setState(t, 'working', { ready: true, hadPrompt: true, notificationType: null })
      break
    case 'Stop':
      setState(t, 'waiting', { ready: true, notificationType: null })
      break
    case 'Notification': {
      const type = typeof payload['notification_type'] === 'string' ? (payload['notification_type'] as string) : null
      const msg = typeof payload['message'] === 'string' ? (payload['message'] as string) : ''
      const approval = type === 'permission_prompt' || /permission|aprova/i.test(msg)
      setState(t, approval ? 'approval' : 'waiting', { ready: true, notificationType: type })
      break
    }
  }
}

export async function startClaudeHooks(onChange: (s: ClaudeSessionState) => void): Promise<void> {
  notify = onChange
  if (server) return
  token = randomBytes(24).toString('hex')
  server = createServer((req, res) => {
    const done = (code: number): void => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end('{}')
    }
    if (req.method !== 'POST' || req.url !== '/hook' || req.headers['x-cockpit-token'] !== token) {
      req.resume()
      return done(403)
    }
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      try {
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
        if (payload && typeof payload === 'object') handleHook(payload)
      } catch {
        /* corpo inválido: ignora */
      }
      done(200)
    })
  })
  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject)
    server!.listen(0, '127.0.0.1', () => {
      const addr = server!.address()
      port = typeof addr === 'object' && addr ? addr.port : 0
      resolve()
    })
  })
  settingsPath = join(app.getPath('userData'), 'cockpit-claude-hooks.json')
  await fs.writeFile(settingsPath, JSON.stringify(hookSettings(), null, 2), 'utf8')

  idleTimer ??= setInterval(checkIdle, 1_000)
}

/** Settings carregados com `claude --settings`: um hook curl por evento. */
function hookSettings(): object {
  // "@-" entre aspas: funciona em cmd, PowerShell e bash.
  const command = `curl -s -m 3 -X POST -H "Content-Type: application/json" -H "X-Cockpit-Token: ${token}" --data-binary "@-" http://127.0.0.1:${port}/hook`
  const entry = [{ hooks: [{ type: 'command', command, timeout: 5 }] }]
  return {
    hooks: {
      SessionStart: entry,
      UserPromptSubmit: entry,
      Stop: entry,
      PostModelSwitch: entry,
      Notification: [{ matcher: '', hooks: [{ type: 'command', command, timeout: 5 }] }]
    }
  }
}

export function stopClaudeHooks(): void {
  if (idleTimer) clearInterval(idleTimer)
  idleTimer = null
  server?.close()
  server = null
}

/** Trecho a acrescentar ao comando do Claude. */
export function claudeArgs(sessionId: string, resume: boolean, cwd: string): string {
  const settings = settingsPath ? ` --settings ${psQuote(settingsPath)}` : ''
  return `${resume ? ` --resume ${sessionId}` : ` --session-id ${sessionId}`}${settings}${graphArgs(cwd)}`
}

/** `--mcp-config` com o CodeGraph quando o projeto tem índice pronto (nunca --strict-mcp-config). */
export function graphArgs(cwd: string): string {
  const mcp = mcpConfigPathFor(cwd)
  return mcp ? ` --mcp-config ${psQuote(mcp)}` : ''
}

/** Uma sessão do Claude começou (aba aberta). */
export function registerSession(sessionId: string, resumed: boolean): void {
  const t = track(sessionId)
  if (resumed) t.hadPrompt = true
  setState(t, 'starting', { ready: false, notificationType: null, outputSinceInput: 0, lastOutput: 0 })
}

/** O usuário digitou na sessão: some o aviso de espera. */
export function sessionInput(sessionId: string): void {
  const t = sessions.get(sessionId)
  if (!t) return
  t.outputSinceInput = 0
  t.inputSeen = true
  if (t.state === 'waiting' || t.state === 'approval') setState(t, 'idle', { notificationType: null })
}

export function sessionOutput(sessionId: string, bytes: number): void {
  const t = sessions.get(sessionId)
  if (!t) return
  t.outputSinceInput += bytes
  t.lastOutput = Date.now()
}

export function sessionExited(sessionId: string): void {
  const t = sessions.get(sessionId)
  if (t) setState(t, 'exited', { notificationType: null })
}

/** Reserva para sessões em que os hooks nunca chegaram. */
function checkIdle(): void {
  const now = Date.now()
  for (const t of sessions.values()) {
    if (t.hooked || !t.inputSeen || t.state === 'exited' || t.state === 'waiting') continue
    if (t.outputSinceInput >= IDLE_MIN_OUTPUT && t.lastOutput && now - t.lastOutput > IDLE_FALLBACK_MS) {
      t.outputSinceInput = 0
      setState(t, 'waiting', { ready: true })
    }
  }
}

export function getSessionStates(): ClaudeSessionState[] {
  return [...sessions.values()].map(publicState)
}
