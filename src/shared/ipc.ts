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
  shellOpenExternal: 'shell:open-external'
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
}
