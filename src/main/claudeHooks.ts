import { randomBytes, randomUUID } from 'node:crypto'
import { promises as fs, readFileSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import type { ClaudeSessionState, ClaudeState } from '@shared/ipc'
import { answerOutput, cleanAnswers, cleanLog, parseQuestions, type AskQuestion, type BoardAnswer } from '@shared/board'
import { currentLimits, mergeLimits, NO_LIMITS, parseLimits, type ClaudeLimits } from '@shared/limits'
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
/** Você pode demorar a responder no quadro; se passar disso, a pergunta aparece no terminal. */
const ASK_TIMEOUT_S = 24 * 60 * 60
const MAX_MESSAGE = 20_000
const MAX_LOG = 200

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Pergunta segurada: a resposta HTTP só sai quando você responde no quadro. */
interface HeldAsk {
  id: string
  questions: AskQuestion[]
  input: Record<string, unknown>
  res: ServerResponse
}

interface Tracked extends ClaudeSessionState {
  /** Algum hook já chegou para esta sessão (desliga a reserva por inatividade). */
  hooked: boolean
  /** O usuário já digitou algo (a reserva só vale depois disso). */
  inputSeen: boolean
  outputSinceInput: number
  lastOutput: number
  asks: HeldAsk[]
}

let server: Server | null = null
let port = 0
let token = ''
let settingsPath = ''
/** Igual ao anterior, mais a status line que informa o limite de uso. */
let statusSettingsPath = ''
let limits: ClaudeLimits = NO_LIMITS
let onLimits: ((l: ClaudeLimits) => void) | null = null
const sessions = new Map<string, Tracked>()
/** Conversas cujas perguntas vão para o quadro; nas outras, nada muda no terminal. */
const boards = new Set<string>()
/** Já foi do quadro nesta execução: a última mensagem é guardada mesmo com o terminal aberto ao lado. */
const interviews = new Set<string>()
let notify: ((s: ClaudeSessionState) => void) | null = null
let idleTimer: NodeJS.Timeout | null = null
let onModel: ((modelId: string) => void) | null = null

/** Modelo ativo visto numa sessão (SessionStart.model ou PostModelSwitch.to_model). */
export function onModelSeen(cb: (modelId: string) => void): void {
  onModel = cb
}

export function onLimitsChanged(cb: (l: ClaudeLimits) => void): void {
  onLimits = cb
}

export const getLimits = (): ClaudeLimits => currentLimits(limits, Date.now())

function handleStatus(payload: Record<string, unknown>): void {
  const next = mergeLimits(getLimits(), parseLimits(payload))
  if (JSON.stringify(next) === JSON.stringify(limits)) return
  limits = next
  onLimits?.(getLimits())
}

export function isSessionId(v: unknown): v is string {
  return typeof v === 'string' && UUID.test(v)
}

function publicState(t: Tracked): ClaudeSessionState {
  const ask = t.asks[0]
  return {
    sessionId: t.sessionId,
    state: t.state,
    ready: t.ready,
    hadPrompt: t.hadPrompt,
    notificationType: t.notificationType,
    hooked: t.hooked,
    ask: ask ? { id: ask.id, questions: ask.questions } : null,
    message: t.message,
    answers: t.answers
  }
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
      lastOutput: 0,
      asks: [],
      ask: null,
      message: null,
      answers: []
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
      setState(t, 'working', { ready: true, hadPrompt: true, notificationType: null, message: null })
      break
    case 'Stop': {
      const last = payload['last_assistant_message']
      const message = interviews.has(sessionId) && typeof last === 'string' ? last.slice(0, MAX_MESSAGE) : null
      setState(t, 'waiting', { ready: true, notificationType: null, message })
      break
    }
    case 'Notification': {
      const type = typeof payload['notification_type'] === 'string' ? (payload['notification_type'] as string) : null
      const msg = typeof payload['message'] === 'string' ? (payload['message'] as string) : ''
      const approval = type === 'permission_prompt' || /permission|aprova/i.test(msg)
      setState(t, approval ? 'approval' : 'waiting', { ready: true, notificationType: type })
      break
    }
  }
}

/** Segura a pergunta para o quadro. false = não é do quadro: o terminal pergunta como sempre. */
function holdAsk(payload: Record<string, unknown>, res: ServerResponse): boolean {
  const sessionId = payload['session_id']
  const input = payload['tool_input']
  if (payload['tool_name'] !== 'AskUserQuestion' || !isSessionId(sessionId) || !boards.has(sessionId)) return false
  const questions = parseQuestions(input)
  if (!questions) return false
  const t = track(sessionId)
  t.hooked = true
  const ask: HeldAsk = { id: randomUUID(), questions, input: input as Record<string, unknown>, res }
  // Esc no terminal (ou o Claude fechou): a pergunta deixa de existir.
  res.on('close', () => {
    if (!t.asks.includes(ask)) return
    const asks = t.asks.filter((a) => a !== ask)
    setState(t, t.state === 'exited' ? 'exited' : 'waiting', { asks })
  })
  setState(t, 'waiting', { ready: true, notificationType: null, message: null, asks: [...t.asks, ask] })
  return true
}

function reply(t: Tracked, ask: HeldAsk, body: object, answers = t.answers): void {
  const asks = t.asks.filter((a) => a !== ask)
  setState(t, asks.length ? 'waiting' : 'working', { asks, answers })
  ask.res.writeHead(200, { 'Content-Type': 'application/json' })
  ask.res.end(JSON.stringify(body))
}

/** Liga ou desliga o quadro numa conversa; ao desligar, as perguntas abertas voltam ao terminal. */
export function setBoard(sessionId: string, on: boolean): void {
  if (on) {
    boards.add(sessionId)
    interviews.add(sessionId)
    return
  }
  boards.delete(sessionId)
  const t = sessions.get(sessionId)
  for (const a of t?.asks ?? []) reply(t!, a, {})
}

/** `answers` null = responder no terminal. false = a pergunta não existe mais ou falta resposta. */
export function answerAsk(sessionId: string, askId: string, answers: unknown, log: unknown): boolean {
  const t = sessions.get(sessionId)
  const ask = t?.asks.find((a) => a.id === askId)
  if (!t || !ask) return false
  if (answers === null) {
    reply(t, ask, {})
    return true
  }
  const clean = cleanAnswers(ask.questions, answers)
  if (!clean) return false
  const kept: BoardAnswer[] = [...t.answers, ...cleanLog(log)].slice(-MAX_LOG)
  reply(t, ask, answerOutput(ask.input, clean), kept)
  return true
}

export async function startClaudeHooks(onChange: (s: ClaudeSessionState) => void): Promise<void> {
  notify = onChange
  if (server) return
  token = randomBytes(24).toString('hex')
  server = createServer((req, res) => {
    const status = req.url === '/status'
    const done = (code: number): void => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      // O que a status line responde aparece no terminal: nada.
      res.end(status ? '' : '{}')
    }
    if (req.method !== 'POST' || (req.url !== '/hook' && !status) || req.headers['x-cockpit-token'] !== token) {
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
        if (!status && payload?.['hook_event_name'] === 'PreToolUse') {
          if (!holdAsk(payload, res)) done(200)
          return
        }
        if (payload && typeof payload === 'object') (status ? handleStatus : handleHook)(payload)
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
  const statusPath = join(app.getPath('userData'), 'cockpit-claude-status.json')
  const statusLine = { type: 'command', command: postCommand('/status') }
  await fs.writeFile(statusPath, JSON.stringify({ ...hookSettings(), statusLine }, null, 2), 'utf8')
  statusSettingsPath = statusPath

  idleTimer ??= setInterval(checkIdle, 1_000)
}

// "@-" entre aspas: funciona em cmd, PowerShell e bash.
const postCommand = (route: string, maxSeconds = 3): string =>
  `curl -s -m ${maxSeconds} -X POST -H "Content-Type: application/json" -H "X-Cockpit-Token: ${token}" --data-binary "@-" http://127.0.0.1:${port}${route}`

/** Settings carregados com `claude --settings`: um hook curl por evento. */
function hookSettings(): object {
  const command = postCommand('/hook')
  const entry = [{ hooks: [{ type: 'command', command, timeout: 5 }] }]
  return {
    hooks: {
      SessionStart: entry,
      UserPromptSubmit: entry,
      Stop: entry,
      PostModelSwitch: entry,
      PreToolUse: [
        {
          matcher: 'AskUserQuestion',
          hooks: [{ type: 'command', command: postCommand('/hook', ASK_TIMEOUT_S), timeout: ASK_TIMEOUT_S, statusMessage: 'Pergunta aberta no quadro do cockpit' }]
        }
      ],
      Notification: [{ matcher: '', hooks: [{ type: 'command', command, timeout: 5 }] }]
    }
  }
}

export function stopClaudeHooks(): void {
  if (idleTimer) clearInterval(idleTimer)
  idleTimer = null
  for (const t of sessions.values()) for (const a of t.asks) a.res.end('{}')
  server?.close()
  server = null
}

/**
 * `--settings` tem prioridade sobre a status line do usuário e do projeto.
 * Quem já usa uma fica com ela (e sem o limite na barra do cockpit).
 */
function hasOwnStatusLine(cwd: string): boolean {
  const files = [join(homedir(), '.claude', 'settings.json'), join(cwd, '.claude', 'settings.json'), join(cwd, '.claude', 'settings.local.json')]
  return files.some((f) => {
    let text: string
    try {
      text = readFileSync(f, 'utf8')
    } catch {
      return false
    }
    try {
      return Boolean((JSON.parse(text) as Record<string, unknown> | null)?.['statusLine'])
    } catch {
      return text.includes('"statusLine"')
    }
  })
}

/** Trecho a acrescentar ao comando do Claude. */
export function claudeArgs(sessionId: string, resume: boolean, cwd: string): string {
  const file = statusSettingsPath && !hasOwnStatusLine(cwd) ? statusSettingsPath : settingsPath
  const settings = file ? ` --settings ${psQuote(file)}` : ''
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
  setState(t, 'starting', { ready: false, notificationType: null, outputSinceInput: 0, lastOutput: 0, asks: [], message: null })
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
  if (t) setState(t, 'exited', { notificationType: null, asks: [] })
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
