// Tipos e canais compartilhados entre main, preload e renderer.
import type { ClaudeLimits } from './limits'
import type { ActionResult, FeatureDetail, FeatureList, ProjectAlerts, ProjectDraft, SetupItem, SecretStatus, SecurityView } from './sdd'
import type { BoardAnswer, PendingAsk } from './board'
import type { ShortcutMap } from './shortcuts'
import type { ModelPatch, NewestModels } from './models'
import type { VaultMode } from './vaultMode'
import type { PomodoroConfig, PomodoroState } from './pomodoro'
import type { Report } from './report'
import type { DailySummary } from './dailySummary'

export interface AppConfig {
  projectsDir: string
  vaultDir: string
  claudeCommand: string
  accent: string
  /** Notificação do Windows quando o Claude espera você. */
  notifications: boolean
  /** Expor a janela do navegador via Chrome DevTools Protocol (vale após reiniciar). */
  cdpEnabled: boolean
  cdpPort: number
  /** Pastas de extensões do Chrome descompactadas, carregadas no perfil do navegador. */
  extensions: string[]
  /** Fonte do terminal ('' = JetBrains Mono embutida). */
  terminalFontFamily: string
  terminalFontSize: number
  shortcuts: ShortcutMap
  /** Texto enviado pelo botão "Finalizar sessão". */
  finalizeMessage: string
  /** Abrir o Obsidian ao iniciar e antes das sessões do Claude, se o MCP do vault estiver fora do ar. */
  autoOpenObsidian: boolean
  /** Links clicados no cockpit (terminal, vault, PRs) abrem no navegador do cockpit em vez do navegador do sistema. */
  openLinksInCockpit: boolean
  pomodoro: PomodoroConfig
  /** Registrar o atalho global da captura rápida. */
  quickCapture: boolean
  /** Pasta do resumo do dia, relativa ao vault. */
  dailyDir: string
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
  /** Arquivo compose na raiz do projeto (nome do arquivo), se houver. */
  composeFile: string | null
  /** Data da última modificação da pasta (ms). */
  modifiedAt: number
}

export type SessionKind = 'claude' | 'shell' | 'command'

/**
 * Id de um comando do projeto (ex.: 'manage:runserver', 'npm:dev', 'make:build',
 * 'compose:up', 'custom:<uuid>'). O main resolve o comando real a partir do id;
 * o renderer nunca envia comando livre para execução.
 */
export type CommandId = string

export type CommandSource = 'manage' | 'npm' | 'make' | 'compose' | 'custom'

export interface ProjectCommand {
  id: CommandId
  label: string
  source: CommandSource
  /** Comando que será executado (só para exibição). */
  command: string
}

export interface ProjectCommands {
  commands: ProjectCommand[]
  /** Arquivos que originaram comandos, ex.: ['manage.py', 'package.json']. */
  detected: string[]
}

export interface PtyCreateOptions {
  /** O main resolve o cwd a partir do id; o renderer nunca passa caminhos. */
  projectId: string
  kind: SessionKind
  cols: number
  rows: number
  /** Só para sessões do Claude sem id salvo: retoma a última conversa (`--continue`). */
  continueConversation?: boolean
  /** Id da conversa do Claude (UUID) atribuído pelo cockpit a esta aba. */
  claudeSessionId?: string
  /** Retoma a conversa `claudeSessionId` (`--resume`) em vez de criar uma nova. */
  resume?: boolean
  /** Só para kind 'command'. */
  commandId?: CommandId
  /** Só Claude: a sessão inteira roda como este agente (`--agent`). O main confere se ele existe. */
  agent?: string
}

export interface SshServer {
  id: string
  label: string
  host: string
  user: string
  port: number
  /** Há senha salva (cifrada no main). A senha nunca chega ao renderer. */
  hasPassword: boolean
}

export interface SshServerInput {
  /** Sem id = novo servidor. */
  id?: string
  label: string
  host: string
  user: string
  port: number
}

export interface SshServerList {
  servers: SshServer[]
  /** safeStorage disponível: sem ele a senha não é salva (só chave/agente ou digitação). */
  canStorePassword: boolean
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

export type BoardKind = 'project' | 'feature'

export interface SavedTerminal {
  /** Sessões 'command' não são restauradas. */
  kind: Exclude<SessionKind, 'command'>
  /** Id da conversa do Claude desta aba (para `--resume`). */
  sessionId?: string
  /** A conversa recebeu ao menos um prompt (só então dá para retomar). */
  hadPrompt?: boolean
  /** Agente da sessão (`--agent`), repetido ao retomar. */
  agent?: string
  /** Entrevista respondida no quadro. */
  board?: BoardKind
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
  /** Origem do painel Vault; sem valor = Vault se configurado, senão Projeto. */
  vaultMode?: VaultMode
  /** Painel de baixo (Docker / To-do) recolhido. */
  dockerCollapsed: boolean
  /** Aba do painel de baixo; sem valor = Docker se o projeto usa Docker, senão To-do. */
  bottomTab?: 'docker' | 'todo'
  /** Grupo "Em andamento" escondido na lista da tela Features. */
  featuresProgressHidden?: boolean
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

// ---------- Etapa 3: Docker ----------

export interface DockerEngineStatus {
  up: boolean
  version: string | null
  /** Ex.: 'WSL2' */
  platform: string | null
  /** Docker Desktop instalado (permite oferecer "iniciar Docker Desktop"). */
  desktopAvailable: boolean
}

export interface ContainerInfo {
  id: string
  name: string
  service: string | null
  image: string
  /** running, exited, paused, restarting, created, dead */
  state: string
  /** Texto do Docker, ex.: "Up 3 minutes" */
  status: string
  /** Portas publicadas, ex.: ["8000→8000"] */
  ports: string[]
}

export interface ContainerStats {
  id: string
  cpu: number
  memUsage: number
  memLimit: number
}

export interface ProjectDockerSummary {
  hasCompose: boolean
  running: number
  total: number
}

export interface DockerSummary {
  engine: DockerEngineStatus
  projects: Record<string, ProjectDockerSummary>
}

export interface DockerLogLine {
  containerId: string
  name: string
  text: string
  stream: 'out' | 'err'
}

export type ContainerAction = 'start' | 'stop' | 'restart'

// ---------- Etapa 5: Vault ----------

export interface VaultNoteMeta {
  /** Caminho relativo ao vault, com '/' e extensão .md. */
  path: string
  title: string
  mtime: number
  tags: string[]
  /** Valor de `projeto:` no frontmatter, se houver. */
  projeto: string | null
}

export interface VaultIndex {
  /** Nome do vault (nome da pasta). */
  name: string
  notes: VaultNoteMeta[]
}

/** Índice dos .md da pasta de um projeto (modo Projeto do painel Vault). */
export interface DocsIndex {
  projectId: string
  /** `path` relativo à raiz do projeto, com '/'. `projeto` é sempre null. */
  notes: VaultNoteMeta[]
  /** Mais .md que o teto (3000): só os primeiros foram indexados. */
  truncated: boolean
}

export interface DocsChange {
  projectId: string
  paths: string[]
}

export interface VaultNote {
  path: string
  title: string
  mtime: number
  /** Markdown sem o bloco de frontmatter. */
  body: string
  frontmatter: Record<string, unknown>
  /** Caminho absoluto do arquivo (usado no prompt para o Claude editar a nota). */
  absPath: string
  /** Linhas ocupadas pelo frontmatter (para mapear linhas do corpo para o arquivo). */
  bodyLineOffset: number
}

export interface VaultSearchHit {
  path: string
  title: string
  snippet: string
}

export interface VaultProjectNote {
  path: string
  title: string
  mtime: number
  reason: 'frontmatter' | 'mention'
  /** `status: em-planejamento` no frontmatter (fora de pastas de arquivo). */
  planning: boolean
}

export interface VaultSummary {
  available: boolean
  name: string | null
  noteCount: number
  /** Projeto → número de notas ligadas. */
  projects: Record<string, number>
}

export interface VaultChange {
  paths: string[]
  summary: VaultSummary
}

// ---------- Etapa 6: Claude ----------

export type ClaudeState = 'starting' | 'idle' | 'working' | 'waiting' | 'approval' | 'exited'

export interface ClaudeSessionState {
  sessionId: string
  state: ClaudeState
  /** Claude pronto para receber texto (hook SessionStart ou reserva). */
  ready: boolean
  hadPrompt: boolean
  notificationType: string | null
  /** Algum hook já chegou desta sessão (sem hooks, só há a reserva por inatividade). */
  hooked: boolean
  /** Pergunta esperando resposta no quadro da entrevista. */
  ask: PendingAsk | null
  /** Última resposta do Claude (só conversas do quadro). */
  message: string | null
  /** Respostas dadas no quadro nesta execução. */
  answers: BoardAnswer[]
}

export interface PromptHistoryEntry {
  ts: number
  projectId: string
  text: string
}

// ---------- Etapa 7: Git ----------

export type GitFileStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflict'

export interface GitFile {
  path: string
  oldPath?: string
  status: GitFileStatus
  additions: number | null
  deletions: number | null
  /** .env, chaves etc.: conteúdo nunca exibido nem enviado ao Claude. */
  secret: boolean
  binary: boolean
}

export interface GitStatus {
  isRepo: boolean
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  files: GitFile[]
}

export interface GitDiff {
  path: string
  status: GitFileStatus
  secret: boolean
  binary: boolean
  tooLarge: boolean
  /** Diff unificado. */
  text: string
}

export interface GitCommitResult {
  ok: boolean
  committed: boolean
  pushed: boolean
  output: string
}

export interface TestResult {
  commandId: string
  label: string
  exitCode: number
  summary: string
  passed: boolean
  at: number
}

// ---------- Etapa 8: navegador ----------

export interface BrowserTabState {
  id: number
  title: string
  url: string
  favicon: string | null
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  /** Container Docker que publica a porta, quando a URL é localhost:PORTA. */
  origin: string | null
}

export interface BrowserState {
  tabs: BrowserTabState[]
  activeId: number | null
  devtools: boolean
  /** Algum cliente CDP conectado (ex.: Playwright MCP do Claude Code). */
  controlled: boolean
  cdp: { enabled: boolean; port: number; active: boolean }
}

export interface ExtensionStatus {
  path: string
  ok: boolean
  name: string | null
  error: string | null
}

/** API da página da janela do navegador (preload próprio). */
export interface CockpitBrowserApi {
  onState(cb: (s: BrowserState) => void): () => void
  ready(): void
  newTab(url?: string): void
  closeTab(id: number): void
  activate(id: number): void
  navigate(input: string): void
  back(): void
  forward(): void
  reload(): void
  stop(): void
  toggleDevtools(): void
  openInChrome(): void
  backToCockpit(): void
  /** Mostra/esconde as views das páginas (para menus e diálogos da barra ficarem por cima). */
  setOverlay(open: boolean): void
  onFocusAddress(cb: () => void): () => void
  window: CockpitApi['window']
}

// ---------- To-do por projeto ----------

export interface TodoItem {
  id: string
  text: string
  done: boolean
  createdAt: number
  doneAt: number | null
}

/** Nota "onde parei" de um projeto. */
export interface ResumeNote {
  text: string
  ts: number
}

/** A lista de um projeto mudou; 'set' = gravada inteira pelo painel To-do, 'op' = mudança de fora dele. */
export interface TodosChange {
  projectId: string
  source: 'set' | 'op'
}

export interface CaptureInfo {
  projects: { id: string; name: string }[]
  suggested: string | null
}

export type SaveResult = { ok: true; path: string } | { ok: false; canceled: boolean; message: string }

export interface CloneProgress {
  phase: string
  percent: number
}

export type CloneResult = { ok: true; projectId: string } | { ok: false; canceled: boolean; message: string }

/** repoUrl: presente quando o repositório já foi criado no GitHub mas o clone não terminou. */
export type CreateRepoResult = { ok: true; projectId: string } | { ok: false; canceled: boolean; message: string; repoUrl?: string }

export const IPC = {
  configGet: 'config:get',
  configSet: 'config:set',
  dialogPickFolder: 'dialog:pick-folder',
  projectsList: 'projects:list',
  projectsClone: 'projects:clone',
  projectsCloneCancel: 'projects:clone-cancel',
  projectsCloneProgress: 'projects:clone-progress',
  projectsCreateRepo: 'projects:create-repo',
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
  timeChanged: 'time:changed',
  dockerSummary: 'docker:summary',
  dockerChanged: 'docker:changed',
  dockerContainers: 'docker:containers',
  dockerStats: 'docker:stats',
  dockerAction: 'docker:action',
  dockerLogsSubscribe: 'docker:logs-subscribe',
  dockerLogsUnsubscribe: 'docker:logs-unsubscribe',
  dockerLogs: 'docker:logs',
  dockerStartDesktop: 'docker:start-desktop',
  commandsList: 'commands:list',
  commandsAddCustom: 'commands:add-custom',
  commandsRemoveCustom: 'commands:remove-custom',
  sshList: 'ssh:list',
  sshSave: 'ssh:save',
  sshRemove: 'ssh:remove',
  ptyUrl: 'pty:url',
  vaultIndex: 'vault:index',
  vaultNote: 'vault:note',
  vaultSearch: 'vault:search',
  vaultProjectNotes: 'vault:project-notes',
  vaultSummary: 'vault:summary',
  vaultChanged: 'vault:changed',
  vaultOpenObsidian: 'vault:open-obsidian',
  vaultToggleTask: 'vault:toggle-task',
  docsIndex: 'docs:index',
  docsNote: 'docs:note',
  docsSearch: 'docs:search',
  docsChanged: 'docs:changed',
  claudeStates: 'claude:states',
  claudeState: 'claude:state',
  claudeBoard: 'claude:board',
  claudeAnswer: 'claude:answer',
  notifyShow: 'notify:show',
  notifyClick: 'notify:click',
  promptHistory: 'prompt:history',
  promptSave: 'prompt:save',
  gitStatus: 'git:status',
  gitDiff: 'git:diff',
  gitDiscard: 'git:discard',
  gitCommit: 'git:commit',
  gitSuggest: 'git:suggest',
  testsLast: 'tests:last',
  testsChanged: 'tests:changed',
  browserOpen: 'browser:open',
  browserState: 'browser:state',
  browserReady: 'browser:ready',
  browserNewTab: 'browser:new-tab',
  browserCloseTab: 'browser:close-tab',
  browserActivate: 'browser:activate',
  browserNavigate: 'browser:navigate',
  browserBack: 'browser:back',
  browserForward: 'browser:forward',
  browserReload: 'browser:reload',
  browserStop: 'browser:stop',
  browserDevtools: 'browser:devtools',
  browserOpenChrome: 'browser:open-chrome',
  browserBackToCockpit: 'browser:back-to-cockpit',
  browserOverlay: 'browser:overlay',
  browserFocusAddress: 'browser:focus-address',
  browserExtensions: 'browser:extensions',
  cdpInfo: 'cdp:info',
  todosGet: 'todos:get',
  todosSet: 'todos:set',
  todosCounts: 'todos:counts',
  todosAll: 'todos:all',
  todosAdd: 'todos:add',
  todosToggle: 'todos:toggle',
  todosChanged: 'todos:changed',
  pomodoroGet: 'pomodoro:get',
  pomodoroStart: 'pomodoro:start',
  pomodoroPause: 'pomodoro:pause',
  pomodoroResume: 'pomodoro:resume',
  pomodoroStop: 'pomodoro:stop',
  pomodoroCounts: 'pomodoro:counts',
  pomodoroChanged: 'pomodoro:changed',
  captureInfo: 'capture:info',
  captureOpen: 'capture:open',
  captureShown: 'capture:shown',
  captureClose: 'capture:close',
  captureStatus: 'capture:status',
  resumeNotesGet: 'resume-notes:get',
  resumeNotesSet: 'resume-notes:set',
  reportGet: 'report:get',
  reportExport: 'report:export',
  dailyGet: 'daily:get',
  dailySave: 'daily:save',
  graphStatus: 'graph:status',
  graphChanged: 'graph:changed',
  graphEnsure: 'graph:ensure',
  graphReindex: 'graph:reindex',
  agentsScan: 'agents:scan',
  agentsApply: 'agents:apply',
  agentsUndo: 'agents:undo',
  agentsList: 'agents:list',
  agentModels: 'agents:models',
  agentModelsApply: 'agents:models-apply',
  agentModelsSnooze: 'agents:models-snooze',
  agentModelsChanged: 'agents:models-changed',
  prList: 'pr:list',
  prDetail: 'pr:detail',
  githubSetToken: 'github:set-token',
  obsidianStatus: 'obsidian:status',
  obsidianOpen: 'obsidian:open',
  obsidianWaitReady: 'obsidian:wait-ready',
  obsidianChanged: 'obsidian:changed',
  projectsCreateLocal: 'projects:createLocal',
  projectsAlerts: 'projects:alerts',
  claudeLimits: 'claude:limits',
  claudeLimitsChanged: 'claude:limitsChanged',
  sddLink: 'sdd:link',
  sddFeatures: 'sdd:features',
  sddFeature: 'sdd:feature',
  sddSpec: 'sdd:spec',
  sddApprove: 'sdd:approve',
  sddDraft: 'sdd:draft',
  sddSetup: 'sdd:setup',
  securityGet: 'security:get',
  securityTest: 'security:test',
  securityScan: 'security:scan',
  securityMark: 'security:mark',
  securityChanged: 'security:changed'
} as const

// ---------- 1.2.0: grafo do codebase (CodeGraph) ----------

export type GraphState = 'not-installed' | 'indexing' | 'ready' | 'error'

export interface GraphStatus {
  projectId: string
  state: GraphState
  message?: string
}

export type ToolsPatch =
  | { kind: 'patch'; lineIndex: number; before: string; after: string }
  /** Sem `tools:` (herda tudo) ou já contém a ferramenta. */
  | { kind: 'has-access' }
  /** Formato que não dá para editar com segurança. */
  | { kind: 'manual' }

/** Agente disponível no seletor (arquivos de ~/.claude/agents e <projeto>/.claude/agents). */
export interface AgentInfo {
  name: string
  description: string
  scope: 'user' | 'project'
}

/** Agente fixado num Opus/Sonnet antigo (por ID); a troca é para o alias. */
export interface AgentModelItem {
  path: string
  name: string
  scope: 'user' | 'project'
  patch: ModelPatch
}

export interface AgentModelNotice {
  items: AgentModelItem[]
  /** Aviso escondido até (ms); 0 = nunca adiado. */
  snoozedUntil: number
  newest: NewestModels
}

/** Agente que ainda não enxerga o CodeGraph (lista de ferramentas fechada). */
export interface AgentToolsItem {
  path: string
  scope: 'user' | 'project'
  patch: Extract<ToolsPatch, { kind: 'patch' | 'manual' }>
}

// ---------- 1.2.0: PRs abertos (só leitura) ----------

export interface PullRequestSummary {
  number: number
  title: string
  author: string
  headRef: string
  baseRef: string
  isDraft: boolean
  /** Comentários gerais + threads inline. */
  commentCount: number
  url: string
  updatedAt: string
}

/** Lista de PRs abertos (até 50) e se o GitHub tem mais. */
export interface PullRequestList {
  items: PullRequestSummary[]
  hasMore: boolean
}

export interface PrComment {
  id: string
  author: string
  body: string
  createdAt: string
  url: string
}

export interface PrReview {
  id: string
  author: string
  state: string
  body: string
  createdAt: string
  url: string
}

export interface PrReviewThread {
  id: string
  path: string
  line: number | null
  isResolved: boolean
  isOutdated: boolean
  diffHunk: string
  comments: PrComment[]
}

export interface PullRequestDetail extends PullRequestSummary {
  comments: PrComment[]
  reviews: PrReview[]
  threads: PrReviewThread[]
  /** Há mais itens no GitHub do que os buscados. */
  truncated: boolean
}

// ---------- 1.3.0: MCP do Obsidian ----------

export interface ObsidianStatus {
  /** Há servidor `obsidian` sse/http local no ~/.claude.json. */
  configured: boolean
  connected: boolean
  port?: number
}

export type PrErrorKind = 'auth' | 'forbidden' | 'rate-limit' | 'graphql' | 'network' | 'no-remote' | 'no-token'

export type PrResult<T> = { ok: true; data: T } | { ok: false; error: { kind: PrErrorKind; message: string; resetAt?: string } }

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
    /** Clona um repositório do GitHub (pelo link) para a pasta de projetos. */
    clone(link: string): Promise<CloneResult>
    cancelClone(): void
    onCloneProgress(cb: (p: CloneProgress) => void): () => void
    /** Cria um repositório na conta do GitHub e o clona; o progresso vem por onCloneProgress. */
    createRepo(name: string, isPrivate: boolean): Promise<CreateRepoResult>
    /** Cria só a pasta, para a entrevista de projeto novo; o repositório nasce no fim dela. */
    createLocal(name: string): Promise<ActionResult>
    /** O que espera por você em cada projeto. */
    alerts(): Promise<Record<string, ProjectAlerts>>
  }
  pty: {
    create(opts: PtyCreateOptions): Promise<PtyCreated>
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    kill(id: string): void
    onData(cb: (id: string, data: string) => void): () => void
    onExit(cb: (e: PtyExit) => void): () => void
    /** URL local detectada na saída de uma aba de comando (servidor de desenvolvimento). */
    onUrl(cb: (id: string, url: string) => void): () => void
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
  docker: {
    summary(): Promise<DockerSummary>
    onChanged(cb: (summary: DockerSummary) => void): () => void
    containers(projectId: string): Promise<ContainerInfo[]>
    stats(projectId: string): Promise<ContainerStats[]>
    action(projectId: string, containerId: string, action: ContainerAction): Promise<void>
    subscribeLogs(projectId: string): void
    unsubscribeLogs(projectId: string): void
    onLogs(cb: (projectId: string, lines: DockerLogLine[]) => void): () => void
    startDesktop(): Promise<boolean>
  }
  commands: {
    list(projectId: string): Promise<ProjectCommands>
    addCustom(projectId: string, label: string, command: string): Promise<ProjectCommands>
    removeCustom(projectId: string, id: CommandId): Promise<ProjectCommands>
  }
  ssh: {
    list(projectId: string): Promise<SshServerList>
    /** password: string = salvar/trocar, null = apagar, undefined = manter a atual. */
    save(projectId: string, server: SshServerInput, password?: string | null): Promise<SshServerList>
    remove(projectId: string, id: string): Promise<SshServerList>
  }
  vault: {
    index(): Promise<VaultIndex | null>
    note(path: string): Promise<VaultNote | null>
    search(query: string): Promise<VaultSearchHit[]>
    projectNotes(projectId: string): Promise<VaultProjectNote[]>
    summary(): Promise<VaultSummary>
    onChanged(cb: (change: VaultChange) => void): () => void
    openInObsidian(path: string): void
    /** Marca/desmarca a tarefa da linha `line` (1-based, do corpo da nota). */
    toggleTask(path: string, line: number, checked: boolean): Promise<boolean>
  }
  /** Docs do projeto: .md da pasta do projeto (só leitura). */
  docs: {
    /** null = projeto inexistente. */
    index(projectId: string): Promise<DocsIndex | null>
    note(projectId: string, path: string): Promise<VaultNote | null>
    search(projectId: string, query: string): Promise<VaultSearchHit[]>
    onChanged(cb: (c: DocsChange) => void): () => void
  }
  claude: {
    states(): Promise<ClaudeSessionState[]>
    onState(cb: (s: ClaudeSessionState) => void): () => void
    /** Manda as perguntas desta conversa para o quadro (ou de volta para o terminal). */
    board(sessionId: string, on: boolean): Promise<void>
    /** `answers` por texto da pergunta; null = responder no terminal. */
    answer(sessionId: string, askId: string, answers: Record<string, string> | null, log: BoardAnswer[]): Promise<boolean>
    limits(): Promise<ClaudeLimits>
    onLimits(cb: (l: ClaudeLimits) => void): () => void
  }
  /** Specs e rascunho do fluxo SDD, lidos do vault. */
  sdd: {
    /** Liga o projeto a uma pasta do vault; null desfaz. */
    link(projectId: string, folder: string | null): Promise<void>
    features(projectId: string): Promise<FeatureList>
    feature(projectId: string, path: string): Promise<FeatureDetail | null>
    /** Spec de qualquer projeto pelo caminho no vault; null = a nota não é uma spec. */
    spec(path: string): Promise<FeatureDetail | null>
    /** Só com clique do usuário; `hash` é o do texto que estava na tela. */
    approve(projectId: string, path: string, hash: string): Promise<ActionResult>
    draft(projectId: string): Promise<ProjectDraft | null>
    setup(projectId: string): Promise<SetupItem[]>
  }
  security: {
    get(projectId: string): Promise<SecurityView>
    test(projectId: string): Promise<ActionResult>
    scan(projectId: string): Promise<ActionResult>
    mark(projectId: string, findingId: string, status: SecretStatus): Promise<ActionResult>
    /** A situação de algum achado mudou no arquivo compartilhado. */
    onChanged(cb: () => void): () => void
  }
  notify: {
    /**
     * `kind: 'done'` pode ser guardada até o fim do foco; 'approval' aparece sempre na hora.
     * `project` é o nome usado quando várias saem juntas.
     */
    show(n: { title: string; body: string; tag: string; project: string; kind: 'done' | 'approval' }): void
    onClick(cb: (tag: string) => void): () => void
  }
  prompts: {
    history(notePath: string): Promise<PromptHistoryEntry[]>
    save(notePath: string, entry: PromptHistoryEntry): Promise<PromptHistoryEntry[]>
  }
  git: {
    status(projectId: string): Promise<GitStatus>
    diff(projectId: string, path: string): Promise<GitDiff | null>
    discard(projectId: string, path: string): Promise<boolean>
    commit(projectId: string, paths: string[], message: string, push: boolean): Promise<GitCommitResult>
    suggest(projectId: string, paths: string[]): Promise<string>
  }
  tests: {
    last(projectId: string): Promise<TestResult | null>
    onChanged(cb: (projectId: string, result: TestResult) => void): () => void
  }
  todos: {
    get(projectId: string): Promise<TodoItem[]>
    set(projectId: string, items: TodoItem[]): Promise<TodoItem[]>
    /** Tarefas pendentes por projeto. */
    counts(): Promise<Record<string, number>>
    all(): Promise<Record<string, TodoItem[]>>
    add(projectId: string, text: string): Promise<TodoItem | null>
    toggle(projectId: string, todoId: string, done: boolean): Promise<boolean>
    onChanged(cb: (c: TodosChange) => void): () => void
  }
  pomodoro: {
    get(): Promise<PomodoroState>
    /** Começa um foco (descarta o que estiver em andamento). */
    start(projectId: string | null, todoId: string | null): void
    pause(): void
    resume(): void
    /** Encerra o foco sem contar, ou pula a pausa. */
    stop(): void
    /** Pomodoros concluídos por tarefa. */
    counts(): Promise<Record<string, number>>
    onChanged(cb: (s: PomodoroState) => void): () => void
  }
  capture: {
    info(): Promise<CaptureInfo>
    open(): void
    close(): void
    onShown(cb: () => void): () => void
    /** O atalho global está registrado? false = em uso por outro programa. */
    status(): Promise<{ enabled: boolean; registered: boolean }>
  }
  resumeNotes: {
    get(): Promise<Record<string, ResumeNote>>
    set(projectId: string, text: string): Promise<Record<string, ResumeNote>>
  }
  report: {
    get(from: string, to: string): Promise<Report>
    exportCsv(from: string, to: string): Promise<SaveResult>
  }
  daily: {
    get(day: string): Promise<DailySummary>
    /** Grava o resumo no vault, trocando só o bloco do cockpit. */
    save(day: string): Promise<SaveResult>
  }
  graph: {
    status(projectId: string): Promise<GraphStatus>
    /** Ao abrir o projeto: cria o índice na primeira vez. */
    ensure(projectId: string): Promise<GraphStatus>
    reindex(projectId: string): Promise<GraphStatus>
    onChanged(cb: (s: GraphStatus) => void): () => void
  }
  agents: {
    /** Agentes (do usuário e do projeto) que precisam de mcp__codegraph em `tools:`. */
    scan(projectId: string | null): Promise<AgentToolsItem[]>
    apply(projectId: string | null, paths: string[]): Promise<{ applied: number; skipped: string[] }>
    /** Restaura os arquivos da última liberação. */
    undo(): Promise<{ restored: number }>
    /** Agentes para o seletor (usuário + projeto). */
    list(projectId: string | null): Promise<AgentInfo[]>
    /** Agentes fixados num Opus/Sonnet antigo e o estado do aviso. */
    models(projectId: string | null): Promise<AgentModelNotice>
    /** Troca `model:` pelo alias (com backup; "desfazer" restaura). */
    applyModels(projectId: string | null, paths: string[]): Promise<{ applied: number; skipped: string[] }>
    /** Esconde o aviso por 7 dias; devolve até quando. */
    snoozeModels(): Promise<number>
    /** Um modelo mais novo apareceu numa sessão: vale reconferir os agentes. */
    onModelsChanged(cb: () => void): () => void
  }
  prs: {
    list(projectId: string): Promise<PrResult<PullRequestList>>
    detail(projectId: string, number: number): Promise<PrResult<PullRequestDetail>>
    /** Token manual (fallback), cifrado no main; null apaga. */
    setToken(token: string | null): Promise<boolean>
  }
  obsidian: {
    status(projectId?: string): Promise<ObsidianStatus>
    /** Ação do usuário: ignora a configuração automática. */
    open(): void
    waitReady(projectId: string, timeoutMs: number): Promise<{ connected: boolean }>
    onChanged(cb: () => void): () => void
  }
  browser: {
    /** Abre (ou foca) a janela do navegador; com URL, abre numa aba nova. */
    open(url?: string): void
    extensions(): Promise<ExtensionStatus[]>
    /** CDP como está agora (pode diferir da configuração até reiniciar). */
    cdpInfo(): Promise<{ enabled: boolean; port: number }>
  }
}
