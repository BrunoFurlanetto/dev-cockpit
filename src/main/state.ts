import Store from 'electron-store'
import {
  DEFAULT_LAYOUT,
  type InitialState,
  type PanelLayout,
  type SavedSession
} from '@shared/ipc'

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
    defaults: { session: null, window: null, pinned: [], lastOpened: {}, layouts: {}, time: {}, customCommands: {} }
  })
  return instance
}

const isId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length < 256 && !/[\\/]/.test(v)

const clamp = (n: unknown, min: number, max: number, fallback: number): number => {
  const x = Number(n)
  return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : fallback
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
        .map((t) => ({ kind: t.kind as 'claude' | 'shell' }))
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

export function setLayout(projectId: unknown, input: unknown): void {
  if (!isId(projectId) || !input || typeof input !== 'object') return
  const raw = input as Partial<PanelLayout>
  const layout: PanelLayout = {
    rightWidth: clamp(raw.rightWidth, 240, 4000, DEFAULT_LAYOUT.rightWidth),
    rightHidden: Boolean(raw.rightHidden),
    vaultRatio: clamp(raw.vaultRatio, 0.1, 0.9, DEFAULT_LAYOUT.vaultRatio),
    vaultCollapsed: Boolean(raw.vaultCollapsed),
    dockerCollapsed: Boolean(raw.dockerCollapsed)
  }
  store().set('layouts', { ...store().get('layouts'), [projectId]: layout })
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
