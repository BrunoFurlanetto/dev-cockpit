// Tipos e canais compartilhados entre main, preload e renderer.

export interface AppConfig {
  projectsDir: string
  vaultDir: string
  claudeCommand: string
  accent: string
}

export interface ProjectInfo {
  /** Nome da pasta (identificador único dentro da pasta de projetos). */
  id: string
  name: string
  path: string
  initials: string
  description: string
  tags: string[]
  branch: string | null
  /** Data da última modificação da pasta (ms). */
  modifiedAt: number
}

export type SessionKind = 'claude' | 'shell'

export interface PtyCreateOptions {
  /** O main resolve o cwd a partir do id; o renderer nunca passa caminhos. */
  projectId: string
  kind: SessionKind
  cols: number
  rows: number
  /** Só para sessões do Claude: retoma a última conversa (`--continue`). */
  continueConversation?: boolean
}

export interface PtyCreated {
  id: string
  title: string
  cwd: string
}

export interface PtyExit {
  id: string
  exitCode: number
}

// ---------- Etapa 2: sessão, fixados, layout, tempo ----------

export interface SavedTerminal {
  kind: SessionKind
}

export interface SavedSession {
  openTabs: string[]
  active: string // 'home' | projectId
  terminals: Record<string, SavedTerminal[]>
  /** Índice da sessão de terminal ativa em cada projeto. */
  currentTerminal: Record<string, number>
}

export interface PanelLayout {
  /** Largura da coluna direita (Vault + Docker), em px. */
  rightWidth: number
  rightHidden: boolean
  /** Fração da altura da coluna direita ocupada pelo Vault (0–1). */
  vaultRatio: number
  vaultCollapsed: boolean
  dockerCollapsed: boolean
}

export const DEFAULT_LAYOUT: PanelLayout = {
  rightWidth: 440,
  rightHidden: false,
  vaultRatio: 0.52,
  vaultCollapsed: false,
  dockerCollapsed: false
}

export interface InitialState {
  session: SavedSession | null
  pinned: string[]
  lastOpened: Record<string, number>
  layouts: Record<string, PanelLayout>
}

/** Segundos por projeto. */
export type TimeMap = Record<string, number>

export interface TimeSummary {
  today: TimeMap
  week: TimeMap
}

export const IPC = {
  configGet: 'config:get',
  configSet: 'config:set',
  dialogPickFolder: 'dialog:pick-folder',
  projectsList: 'projects:list',
  ptyCreate: 'pty:create',
  ptyWrite: 'pty:write',
  ptyResize: 'pty:resize',
  ptyKill: 'pty:kill',
  ptyData: 'pty:data',
  ptyExit: 'pty:exit',
  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggle-maximize',
  windowClose: 'window:close',
  windowMaximizedChanged: 'window:maximized-changed',
  shellOpenExternal: 'shell:open-external',
  stateInitial: 'state:initial',
  sessionSave: 'session:save',
  sessionClear: 'session:clear',
  projectsSetPinned: 'projects:set-pinned',
  projectsTouch: 'projects:touch',
  layoutSet: 'layout:set',
  timeSetActive: 'time:set-active',
  timeActivity: 'time:activity',
  timeGet: 'time:get',
  timeChanged: 'time:changed'
} as const

export interface CockpitApi {
  config: {
    get(): Promise<AppConfig | null>
    set(config: AppConfig): Promise<AppConfig>
  }
  dialog: {
    pickFolder(title: string, defaultPath?: string): Promise<string | null>
  }
  projects: {
    list(): Promise<ProjectInfo[]>
  }
  pty: {
    create(opts: PtyCreateOptions): Promise<PtyCreated>
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    kill(id: string): void
    onData(cb: (id: string, data: string) => void): () => void
    onExit(cb: (e: PtyExit) => void): () => void
  }
  window: {
    minimize(): void
    toggleMaximize(): void
    close(): void
    onMaximizedChanged(cb: (maximized: boolean) => void): () => void
  }
  shell: {
    openExternal(url: string): void
  }
  state: {
    initial(): Promise<InitialState>
    saveSession(session: SavedSession): void
    clearSession(): void
    setPinned(projectId: string, pinned: boolean): Promise<string[]>
    touch(projectId: string): Promise<Record<string, number>>
    setLayout(projectId: string, layout: PanelLayout): void
  }
  time: {
    setActive(projectId: string | null): void
    activity(): void
    get(): Promise<TimeSummary>
    onChanged(cb: (summary: TimeSummary) => void): () => void
  }
}
