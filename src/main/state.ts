import { randomUUID } from 'node:crypto'
import Store from 'electron-store'
import {
  DEFAULT_LAYOUT,
  type InitialState,
  type PanelLayout,
  type ResumeNote,
  type SavedSession,
  type PromptHistoryEntry,
  type TodoItem
} from '@shared/ipc'
import { isAgentName } from '@shared/agents'
import { IDLE_POMODORO, sanitizePomodoroState, type PomodoroEntry, type PomodoroState } from '@shared/pomodoro'
import { archiveRemoved, type DoneLogItem } from './todoLog'
import { BASELINE_NEWEST, mergeSeen, type NewestModels } from '@shared/models'

export interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}

interface StateSchema {
  session: SavedSession | null
  window: WindowState | null
  pinned: string[]
  lastOpened: Record<string, number>
  layouts: Record<string, PanelLayout>
  /** 'YYYY-MM-DD' → projeto → segundos */
  time: Record<string, Record<string, number>>
  /** Comandos personalizados por projeto. */
  customCommands: Record<string, CustomCommand[]>
  /** Prompts enviados ao Claude, por nota do vault. */
  promptHistory: Record<string, PromptHistoryEntry[]>
  /** Janela do navegador: aberta, posição e abas. */
  browser: SavedBrowser | null
  /** To-do por projeto. */
  todos: Record<string, TodoItem[]>
  /** Versões mais novas de Opus/Sonnet vistas nas sessões. */
  seenModels: NewestModels | null
  /** Aviso de modelo antigo nos agentes escondido até (ms). */
  modelNoticeSnoozedUntil: number
  /** Servidores SSH por projeto (sem senha: ela fica cifrada em arquivo próprio). */
  sshServers: Record<string, StoredSshServer[]>
  pomodoro: PomodoroState
  /** Focos concluídos, do mais antigo para o mais novo. */
  pomodoroLog: PomodoroEntry[]
  /** Tarefas concluídas que saíram da lista (continuam no resumo do dia). */
  doneLog: DoneLogItem[]
  /** "Onde parei" por projeto. */
  resumeNotes: Record<string, ResumeNote>
  /** Pasta do vault escolhida à mão, por projeto. */
  vaultLinks: Record<string, string>
}

export interface StoredSshServer {
  id: string
  label: string
  host: string
  user: string
  port: number
}

export interface SavedBrowser {
  open: boolean
  bounds?: { x: number; y: number; width: number; height: number }
  maximized: boolean
  urls: string[]
  active: number
}

export interface CustomCommand {
  id: string
  label: string
  command: string
}

// Criado sob demanda (userData pode ser ajustado antes do primeiro uso).
let instance: Store<StateSchema> | null = null
function store(): Store<StateSchema> {
  instance ??= new Store<StateSchema>({
    name: 'state',
    defaults: { session: null, window: null, pinned: [], lastOpened: {}, layouts: {}, time: {}, customCommands: {}, promptHistory: {}, browser: null, todos: {}, seenModels: null, modelNoticeSnoozedUntil: 0, sshServers: {}, pomodoro: IDLE_POMODORO, pomodoroLog: [], doneLog: [], resumeNotes: {}, vaultLinks: {} }
  })
  return instance
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const isId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length < 256 && !/[\\/]/.test(v)

const clamp = (n: unknown, min: number, max: number, fallback: number): number => {
  const x = Number(n)
  return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : fallback
}

// ---------- Modelos dos agentes ----------

/** Mais novo entre a base embutida e o que já foi visto nas sessões. */
export function getNewestModels(): NewestModels {
  const seen = store().get('seenModels')
  let n = BASELINE_NEWEST
  if (seen) for (const f of ['opus', 'sonnet'] as const) n = mergeSeen(n, `claude-${f}-${seen[f][0]}-${seen[f][1]}`)
  return n
}

/** Registra o modelo de uma sessão; true se for mais novo que tudo que já se conhecia. */
export function noteModelSeen(modelId: string): boolean {
  const cur = getNewestModels()
  const next = mergeSeen(cur, modelId)
  if (next === cur) return false
  store().set('seenModels', next)
  return true
}

export const MODEL_NOTICE_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000

export function getModelSnooze(): number {
  return Number(store().get('modelNoticeSnoozedUntil')) || 0
}

export function snoozeModelNotice(): number {
  const until = Date.now() + MODEL_NOTICE_SNOOZE_MS
  store().set('modelNoticeSnoozedUntil', until)
  return until
}

// ---------- Sessão ----------

export function sanitizeSession(input: unknown): SavedSession | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Partial<SavedSession>
  const openTabs = Array.isArray(raw.openTabs) ? [...new Set(raw.openTabs.filter(isId))].slice(0, 30) : []
  const active = isId(raw.active) && (raw.active === 'home' || openTabs.includes(raw.active)) ? raw.active : 'home'
  const terminals: SavedSession['terminals'] = {}
  const currentTerminal: SavedSession['currentTerminal'] = {}
  for (const id of openTabs) {
    const list = raw.terminals?.[id]
    if (Array.isArray(list)) {
      terminals[id] = list
        .filter((t) => t && (t.kind === 'claude' || t.kind === 'shell'))
        .slice(0, 20)
        .map((t) => {
          const out: SavedSession['terminals'][string][number] = { kind: t.kind as 'claude' | 'shell' }
          if (t.kind === 'claude' && typeof t.sessionId === 'string' && UUID_RE.test(t.sessionId)) {
            out.sessionId = t.sessionId
            out.hadPrompt = Boolean(t.hadPrompt)
          }
          if (t.kind === 'claude' && isAgentName(t.agent)) out.agent = t.agent
          if (out.sessionId && (t.board === 'project' || t.board === 'feature')) out.board = t.board
          return out
        })
    }
    const cur = raw.currentTerminal?.[id]
    if (typeof cur === 'number') currentTerminal[id] = clamp(cur, 0, 19, 0)
  }
  return { openTabs, active, terminals, currentTerminal }
}

export function saveSession(input: unknown): void {
  const s = sanitizeSession(input)
  if (s) store().set('session', s)
}

export function clearSession(): void {
  store().set('session', null)
}

// ---------- Janela ----------

export function getWindowState(): WindowState | null {
  return store().get('window')
}

export function saveWindowState(w: WindowState): void {
  store().set('window', w)
}

// ---------- Fixados e último acesso ----------

export function setPinned(projectId: unknown, pinned: boolean): string[] {
  if (!isId(projectId)) return store().get('pinned')
  const list = store().get('pinned').filter((p) => p !== projectId)
  if (pinned) list.push(projectId)
  store().set('pinned', list)
  return list
}

export function touchProject(projectId: unknown): Record<string, number> {
  const map = { ...store().get('lastOpened') }
  if (isId(projectId)) {
    map[projectId] = Date.now()
    store().set('lastOpened', map)
  }
  return map
}

// ---------- Layout ----------

export function sanitizeLayout(input: unknown): PanelLayout {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<PanelLayout>
  return {
    rightWidth: clamp(raw.rightWidth, 240, 4000, DEFAULT_LAYOUT.rightWidth),
    rightHidden: Boolean(raw.rightHidden),
    vaultRatio: clamp(raw.vaultRatio, 0.1, 0.9, DEFAULT_LAYOUT.vaultRatio),
    vaultCollapsed: Boolean(raw.vaultCollapsed),
    dockerCollapsed: Boolean(raw.dockerCollapsed),
    ...(raw.bottomTab === 'docker' || raw.bottomTab === 'todo' ? { bottomTab: raw.bottomTab } : {}),
    ...(raw.vaultMode === 'vault' || raw.vaultMode === 'project' ? { vaultMode: raw.vaultMode } : {}),
    ...(raw.featuresProgressHidden === true ? { featuresProgressHidden: true } : {})
  }
}

export function setLayout(projectId: unknown, input: unknown): void {
  if (!isId(projectId) || !input || typeof input !== 'object') return
  store().set('layouts', { ...store().get('layouts'), [projectId]: sanitizeLayout(input) })
}

export function getInitialState(): InitialState {
  const s = store()
  return {
    session: s.get('session'),
    pinned: s.get('pinned'),
    lastOpened: s.get('lastOpened'),
    layouts: s.get('layouts')
  }
}

// ---------- Tempo ----------

export function getTimeBuckets(): Record<string, Record<string, number>> {
  return store().get('time')
}

export function saveTimeBuckets(time: Record<string, Record<string, number>>): void {
  store().set('time', time)
}

// ---------- Comandos personalizados ----------

export function getCustomCommands(projectId: string): CustomCommand[] {
  return store().get('customCommands')[projectId] ?? []
}

export function setCustomCommands(projectId: string, list: CustomCommand[]): void {
  if (!isId(projectId)) return
  store().set('customCommands', { ...store().get('customCommands'), [projectId]: list })
}

// ---------- Servidores SSH ----------

export function getSshServers(projectId: string): StoredSshServer[] {
  return (store().get('sshServers') ?? {})[projectId] ?? []
}

export function setSshServers(projectId: string, list: StoredSshServer[]): void {
  if (!isId(projectId)) return
  store().set('sshServers', { ...(store().get('sshServers') ?? {}), [projectId]: list })
}

/** Ids de todos os servidores cadastrados (para limpar senhas órfãs). */
export function allSshServerIds(): Set<string> {
  return new Set(Object.values(store().get('sshServers') ?? {}).flatMap((l) => l.map((s) => s.id)))
}

// ---------- Histórico de prompts por nota ----------

const MAX_PROMPTS_PER_NOTE = 20

export function getPromptHistory(notePath: string): PromptHistoryEntry[] {
  return store().get('promptHistory')[notePath] ?? []
}

/** Chave válida do histórico de prompts: caminho de .md (qualquer caixa), até 1024 caracteres. */
export function isPromptHistoryKey(key: unknown): key is string {
  return typeof key === 'string' && key.toLowerCase().endsWith('.md') && key.length <= 1024
}

export function savePrompt(notePath: unknown, entry: unknown): PromptHistoryEntry[] {
  if (!isPromptHistoryKey(notePath)) return []
  const e = entry as Partial<PromptHistoryEntry> | null
  if (!e || typeof e.text !== 'string' || !e.text.trim() || typeof e.projectId !== 'string') return getPromptHistory(notePath)
  const clean: PromptHistoryEntry = { ts: Date.now(), projectId: e.projectId.slice(0, 256), text: e.text.slice(0, 50_000) }
  const list = [clean, ...getPromptHistory(notePath)].slice(0, MAX_PROMPTS_PER_NOTE)
  store().set('promptHistory', { ...store().get('promptHistory'), [notePath]: list })
  return list
}

// ---------- Janela do navegador ----------

export function getBrowserState(): SavedBrowser | null {
  return store().get('browser')
}

export function saveBrowserState(b: SavedBrowser): void {
  const urls = Array.isArray(b.urls) ? b.urls.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u)).slice(0, 30) : []
  store().set('browser', {
    open: Boolean(b.open),
    bounds: b.bounds,
    maximized: Boolean(b.maximized),
    urls,
    active: clamp(b.active, 0, Math.max(0, urls.length - 1), 0)
  })
}

// ---------- To-do por projeto ----------

const MAX_TODOS = 500

export function getTodos(projectId: unknown): TodoItem[] {
  return isId(projectId) ? (store().get('todos')[projectId] ?? []) : []
}

export function saveTodos(projectId: unknown, input: unknown): TodoItem[] {
  if (!isId(projectId) || !Array.isArray(input)) return getTodos(projectId)
  const seen = new Set<string>()
  const list: TodoItem[] = []
  for (const raw of input.slice(0, MAX_TODOS)) {
    const t = raw as Partial<TodoItem> | null
    if (!t || typeof t.id !== 'string' || !t.id || t.id.length > 64 || seen.has(t.id)) continue
    const text = typeof t.text === 'string' ? t.text.replace(/[\r\n]+/g, ' ').trim().slice(0, 500) : ''
    if (!text) continue
    seen.add(t.id)
    const done = Boolean(t.done)
    list.push({
      id: t.id,
      text,
      done,
      createdAt: Number.isFinite(t.createdAt) ? Number(t.createdAt) : Date.now(),
      doneAt: done ? (Number.isFinite(t.doneAt) ? Number(t.doneAt) : Date.now()) : null
    })
  }
  const log = store().get('doneLog')
  const nextLog = archiveRemoved(projectId, getTodos(projectId), list, log)
  if (nextLog !== log) store().set('doneLog', nextLog)
  store().set('todos', { ...store().get('todos'), [projectId]: list })
  return list
}

export function allTodos(): Record<string, TodoItem[]> {
  return store().get('todos')
}

export function getDoneLog(): DoneLogItem[] {
  return store().get('doneLog')
}

/** Acrescenta uma tarefa (captura rápida, Meu dia); null se o texto for vazio ou a lista estiver cheia. */
export function addTodo(projectId: unknown, text: unknown): TodoItem | null {
  if (!isId(projectId) || typeof text !== 'string') return null
  const id = randomUUID()
  const list = saveTodos(projectId, [...getTodos(projectId), { id, text, done: false, createdAt: Date.now(), doneAt: null }])
  return list.find((t) => t.id === id) ?? null
}

export function setTodoDone(projectId: unknown, todoId: unknown, done: boolean): boolean {
  const list = getTodos(projectId)
  if (!list.some((t) => t.id === todoId)) return false
  saveTodos(projectId, list.map((t) => (t.id === todoId ? { ...t, done, doneAt: done ? Date.now() : null } : t)))
  return true
}

// ---------- Pomodoro ----------

const MAX_POMODOROS = 10_000

export function getPomodoro(): PomodoroState {
  return sanitizePomodoroState(store().get('pomodoro'))
}

export function savePomodoro(s: PomodoroState): void {
  store().set('pomodoro', s)
}

export function getPomodoroLog(): PomodoroEntry[] {
  return store().get('pomodoroLog')
}

export function logPomodoro(e: PomodoroEntry): void {
  store().set('pomodoroLog', [...getPomodoroLog(), e].slice(-MAX_POMODOROS))
}

// ---------- Onde parei ----------

const MAX_RESUME_NOTE = 2000

export function getResumeNotes(): Record<string, ResumeNote> {
  return store().get('resumeNotes')
}

/** Texto vazio apaga a nota. */
export function setResumeNote(projectId: unknown, text: unknown): Record<string, ResumeNote> {
  if (!isId(projectId)) return getResumeNotes()
  const clean = typeof text === 'string' ? text.trim().slice(0, MAX_RESUME_NOTE) : ''
  const { [projectId]: current, ...rest } = getResumeNotes()
  // Fechar o projeto sem mexer na nota não a torna mais recente.
  const next = !clean ? rest : { ...rest, [projectId]: current?.text === clean ? current : { text: clean, ts: Date.now() } }
  store().set('resumeNotes', next)
  return next
}

// ---------- Ligação com o vault ----------

export function getVaultLinks(): Record<string, string> {
  return store().get('vaultLinks')
}

/** null desfaz a escolha. */
export function setVaultLink(projectId: string, folder: string | null): void {
  if (!isId(projectId)) return
  const { [projectId]: _old, ...rest } = getVaultLinks()
  void _old
  store().set('vaultLinks', folder ? { ...rest, [projectId]: folder } : rest)
}

export function todoCounts(): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [id, list] of Object.entries(store().get('todos'))) {
    const n = list.filter((t) => !t.done).length
    if (n) out[id] = n
  }
  return out
}
