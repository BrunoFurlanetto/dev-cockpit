import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AppConfig,
  CommandId,
  DockerSummary,
  PanelLayout,
  ProjectCommand,
  ProjectInfo,
  SavedSession,
  SavedTerminal,
  TimeSummary,
  VaultChange,
  VaultIndex,
  VaultNote,
  VaultSummary,
  ClaudeSessionState,
  ResumeNote,
  GraphStatus,
  ObsidianStatus
} from '@shared/ipc'
import { TitleBar, TODAY } from './components/TitleBar'
import { Setup, type Section } from './components/Setup'
import { Home } from './components/Home'
import { CloneDialog } from './components/CloneDialog'
import type { ProjectAlerts } from '@shared/sdd'
import { NewProjectDialog } from './components/NewProjectDialog'
import { CreateRepoDialog } from './components/CreateRepoDialog'
import { ProjectView, type ClaudeTab } from './components/ProjectView'
import type { PromptSource } from './prPrompt'
import { PromptDialog, type ClaudeSessionRef, type PromptTarget } from './components/PromptDialog'
import { TodayView, type TodayTab } from './components/TodayView'
import { ResumeBanner, ResumeNoteDialog } from './components/ResumeNote'
import { PomodoroWidget } from './components/PomodoroWidget'
import { toggleFocus, usePomodoro } from './usePomodoro'
import { ModelNotice } from './components/ModelNotice'
import { Toast } from './components/Toast'
import { Palette, type PaletteItem } from './components/Palette'
import type { ProjectRequest, ProjectRequestBody } from './requests'
import { DEFAULT_SHORTCUTS, formatCombo } from '@shared/shortcuts'
import { matchShortcut, shortcutCapture } from './shortcuts'

type Screen = 'loading' | 'setup' | 'main'

interface RestoreInfo {
  terminals?: SavedTerminal[]
  current?: number
}

/** Abas fixas, que não são projetos. */
const FIXED_TABS = ['home', TODAY]

const ACTIVITY_THROTTLE_MS = 10_000

function EngineLabel({ docker }: { docker: DockerSummary | null }): React.JSX.Element | null {
  if (!docker) return null
  const e = docker.engine
  if (!e.up) return <span>Docker Engine parado</span>
  return <span>{`Docker Engine${e.version ? ` ${e.version}` : ''}${e.platform ? ` · ${e.platform}` : ''}`}</span>
}

const CODEGRAPH_INSTALL = 'npm i -g @colbymchenry/codegraph'
const CODEGRAPH_INSTALL_PS = 'irm https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.ps1 | iex'

function GraphLabel({ projectId, onInstall, onAgents }: { projectId: string; onInstall: () => void; onAgents: () => void }): React.JSX.Element | null {
  const [status, setStatus] = useState<GraphStatus | null>(null)
  const [blocked, setBlocked] = useState(0)
  useEffect(() => {
    if (status?.state !== 'ready') return
    void window.cockpit.agents.scan(projectId).then((items) => setBlocked(items.filter((i) => i.patch.kind === 'patch').length))
  }, [projectId, status?.state])
  useEffect(() => {
    let alive = true
    void window.cockpit.graph.status(projectId).then((s) => alive && setStatus(s))
    const off = window.cockpit.graph.onChanged((s) => {
      if (s.projectId === projectId) setStatus(s)
    })
    return () => {
      alive = false
      off()
    }
  }, [projectId])
  if (!status) return null
  const reindex = (): void => void window.cockpit.graph.reindex(projectId).then(setStatus)
  if (status.state === 'not-installed')
    return (
      <span>
        grafo: não instalado ·{' '}
        <button className="statusbar-link" onClick={onInstall}>
          instalar
        </button>{' '}
        ·{' '}
        <button className="statusbar-link" onClick={() => void window.cockpit.graph.ensure(projectId).then(setStatus)}>
          verificar
        </button>
      </span>
    )
  if (status.state === 'indexing') return <span>grafo: indexando…</span>
  return (
    <span title={status.state === 'error' ? status.message : 'CodeGraph disponível nas sessões do Claude'}>
      {status.state === 'error' ? 'grafo: erro' : 'grafo: pronto'} ·{' '}
      <button className="statusbar-link" onClick={reindex}>
        reindexar
      </button>
      {status.state === 'ready' && blocked > 0 && (
        <>
          {' '}
          ·{' '}
          <button className="statusbar-link" onClick={onAgents} title="Agentes com tools: fechado ainda não enxergam o grafo">
            liberar nos agentes ({blocked})
          </button>
        </>
      )}
    </span>
  )
}

/** Estado do MCP do Obsidian no rodapé; some quando não há servidor `obsidian` local configurado. */
function VaultMcpLabel({ projectId }: { projectId: string }): React.JSX.Element | null {
  const [status, setStatus] = useState<ObsidianStatus | null>(null)
  const refresh = useCallback(() => {
    void window.cockpit.obsidian
      .status(projectId)
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [projectId])
  useEffect(() => {
    setStatus(null)
    refresh()
    const timer = setInterval(() => {
      if (document.hasFocus()) refresh()
    }, 10_000)
    window.addEventListener('focus', refresh)
    const off = window.cockpit.obsidian.onChanged(refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      off()
    }
  }, [refresh])
  if (!status?.configured) return null
  if (status.connected) return <span>vault MCP ● conectado</span>
  return (
    <span>
      vault MCP ○ desligado ·{' '}
      <button
        className="statusbar-link"
        onClick={() => {
          window.cockpit.obsidian.open()
          setTimeout(refresh, 3000)
        }}
      >
        abrir Obsidian
      </button>
    </span>
  )
}

export function App(): React.JSX.Element {
  const [screen, setScreen] = useState<Screen>('loading')
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<Section | undefined>(undefined)
  // A seção pedida (ex.: "liberar nos agentes") vale só para aquela abertura.
  useEffect(() => {
    if (!settingsOpen) setSettingsSection(undefined)
  }, [settingsOpen])
  const [projects, setProjects] = useState<ProjectInfo[] | null>(null)
  const [openTabs, setOpenTabs] = useState<ProjectInfo[]>([])
  const [active, setActive] = useState<string>('home')
  const [pinned, setPinned] = useState<string[]>([])
  const [lastOpened, setLastOpened] = useState<Record<string, number>>({})
  const [layouts, setLayouts] = useState<Record<string, PanelLayout>>({})
  const [savedLayouts, setSavedLayouts] = useState<Set<string>>(new Set())
  const [time, setTime] = useState<TimeSummary>({ today: {}, week: {} })
  const [todayTab, setTodayTab] = useState<TodayTab>('day')
  const pomodoro = usePomodoro()
  const [resumeNotes, setResumeNotes] = useState<Record<string, ResumeNote>>({})
  /** Diálogo "onde parei": fechando o projeto ou só editando a nota. */
  const [noteDialog, setNoteDialog] = useState<{ projectId: string; closing: boolean } | null>(null)
  const [cloneOpen, setCloneOpen] = useState(false)
  const [createRepoOpen, setCreateRepoOpen] = useState(false)
  const [newProjectOpen, setNewProjectOpen] = useState(false)
  const [alerts, setAlerts] = useState<Record<string, ProjectAlerts>>({})
  const [toast, setToast] = useState<string | null>(null)
  const [docker, setDocker] = useState<DockerSummary | null>(null)
  const [vaultIndex, setVaultIndex] = useState<VaultIndex | null>(null)
  const [vaultSummary, setVaultSummary] = useState<VaultSummary | null>(null)
  const [vaultChange, setVaultChange] = useState<VaultChange | null>(null)
  const [claudeStates, setClaudeStates] = useState<Record<string, ClaudeSessionState>>({})
  const [claudeTabs, setClaudeTabs] = useState<Record<string, ClaudeTab[]>>({})
  const [prompt, setPrompt] = useState<{ source: PromptSource; projectId: string } | null>(null)
  const [gitInfo, setGitInfo] = useState<Record<string, { branch: string | null; changed: number }>>({})

  useEffect(() => {
    const load = (): void => {
      void window.cockpit.vault.index().then(setVaultIndex)
      void window.cockpit.vault.summary().then(setVaultSummary)
    }
    load()
    return window.cockpit.vault.onChanged((c) => {
      setVaultChange(c)
      setVaultSummary(c.summary)
      void window.cockpit.vault.index().then(setVaultIndex)
    })
  }, [])

  const loadAlerts = useCallback(() => {
    void window.cockpit.projects.alerts().then(setAlerts, () => undefined)
  }, [])
  // Vários arquivos mudam em sequência quando os agentes trabalham.
  useEffect(() => {
    if (!projects) return
    const t = setTimeout(loadAlerts, 1000)
    return () => clearTimeout(t)
  }, [projects, vaultChange, loadAlerts])
  useEffect(() => window.cockpit.security.onChanged(loadAlerts), [loadAlerts])

  useEffect(() => {
    void window.cockpit.resumeNotes.get().then(setResumeNotes)
  }, [])

  useEffect(() => {
    void window.cockpit.docker.summary().then(setDocker)
    return window.cockpit.docker.onChanged(setDocker)
  }, [])

  // Sessão salva lida na inicialização; aplicada quando a lista de projetos chegar.
  const savedSession = useRef<SavedSession | null>(null)
  const restored = useRef(false)
  // Sessões restauradas por projeto (consumidas na montagem do ProjectView).
  const restoreInfo = useRef<Record<string, RestoreInfo>>({})
  // Estado atual dos terminais por projeto, reportado pelos ProjectViews.
  const terminals = useRef<Record<string, { list: SavedTerminal[]; current: number }>>({})

  const loadProjects = useCallback(async () => {
    setProjects(await window.cockpit.projects.list())
  }, [])

  useEffect(() => {
    void Promise.all([window.cockpit.config.get(), window.cockpit.state.initial(), window.cockpit.time.get()]).then(
      ([cfg, initial, t]) => {
        savedSession.current = initial.session
        setPinned(initial.pinned)
        setLastOpened(initial.lastOpened)
        setLayouts(initial.layouts)
        setSavedLayouts(new Set(Object.keys(initial.layouts)))
        setTime(t)
        setConfig(cfg)
        setScreen(cfg ? 'main' : 'setup')
        if (cfg) void loadProjects()
        else restored.current = true // primeira execução: nada a restaurar
      }
    )
    return window.cockpit.time.onChanged(setTime)
  }, [loadProjects])

  // Restaura abas e terminais quando os projetos chegarem.
  useEffect(() => {
    if (restored.current || !projects) return
    restored.current = true
    const s = savedSession.current
    if (!s || s.openTabs.length === 0) return
    const tabs = s.openTabs.map((id) => projects.find((p) => p.id === id)).filter((p): p is ProjectInfo => !!p)
    if (tabs.length === 0) return
    let termCount = 0
    for (const p of tabs) {
      const list = s.terminals[p.id] ?? []
      restoreInfo.current[p.id] = { terminals: list, current: s.currentTerminal[p.id] ?? 0 }
      termCount += list.length
    }
    setOpenTabs(tabs)
    setActive(tabs.some((t) => t.id === s.active) ? s.active : 'home')
    const abas = tabs.length === 1 ? '1 aba' : `${tabs.length} abas`
    const terms = termCount === 1 ? '1 terminal' : `${termCount} terminais`
    setToast(`Sessão restaurada · ${abas}, ${terms}`)
  }, [projects])

  useEffect(() => {
    if (config) document.documentElement.style.setProperty('--accent', config.accent)
  }, [config])

  // ---------- Persistência da sessão ----------

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleSave = useCallback(() => {
    if (!restored.current) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      const ids = openTabsRef.current.map((t) => t.id)
      const session: SavedSession = {
        openTabs: ids,
        active: activeRef.current,
        terminals: Object.fromEntries(ids.map((id) => [id, terminals.current[id]?.list ?? []])),
        currentTerminal: Object.fromEntries(ids.map((id) => [id, terminals.current[id]?.current ?? 0]))
      }
      window.cockpit.state.saveSession(session)
    }, 300)
  }, [])

  const openTabsRef = useRef(openTabs)
  const activeRef = useRef(active)
  openTabsRef.current = openTabs
  activeRef.current = active

  useEffect(() => {
    scheduleSave()
  }, [openTabs, active, scheduleSave])

  const onSessionsChange = useCallback(
    (projectId: string, list: SavedTerminal[], current: number) => {
      terminals.current[projectId] = { list, current }
      scheduleSave()
    },
    [scheduleSave]
  )

  // ---------- Tempo ----------

  const showSetup = screen === 'setup' || settingsOpen
  const timedProject = !showSetup && !FIXED_TABS.includes(active) ? active : null

  useEffect(() => {
    window.cockpit.time.setActive(timedProject)
  }, [timedProject])

  useEffect(() => {
    let last = 0
    const ping = (): void => {
      const now = Date.now()
      if (now - last < ACTIVITY_THROTTLE_MS) return
      last = now
      window.cockpit.time.activity()
    }
    const events = ['keydown', 'mousedown', 'mousemove', 'wheel'] as const
    for (const ev of events) window.addEventListener(ev, ping, { capture: true, passive: true })
    return () => {
      for (const ev of events) window.removeEventListener(ev, ping, { capture: true })
    }
  }, [])

  // Atualiza o resumo ao voltar para a home.
  useEffect(() => {
    if (active === 'home' && screen === 'main') void window.cockpit.time.get().then(setTime)
  }, [active, screen])

  // ---------- Ações ----------

  const onConfigSaved = (cfg: AppConfig): void => {
    const dirChanged = cfg.projectsDir !== config?.projectsDir
    setConfig(cfg)
    setSettingsOpen(false)
    setScreen('main')
    if (dirChanged) {
      // Projetos abertos pertencem à pasta antiga.
      setOpenTabs([])
      setActive('home')
      terminals.current = {}
      setProjects(null)
      void loadProjects()
    }
  }

  const openProject = (p: ProjectInfo): void => {
    setOpenTabs((tabs) => (tabs.some((t) => t.id === p.id) ? tabs : [...tabs, p]))
    setActive(p.id)
    void window.cockpit.state.touch(p.id).then(setLastOpened)
  }

  const onCloned = async (projectId: string): Promise<void> => {
    setCloneOpen(false)
    setCreateRepoOpen(false)
    const list = await window.cockpit.projects.list()
    setProjects(list)
    const p = list.find((x) => x.id === projectId)
    if (!p) return
    setSettingsOpen(false)
    openProject(p)
  }

  const openView = (p: ProjectInfo, view: 'features' | 'security' | 'project'): void => {
    openProject(p)
    sendRequest(p.id, { type: 'view', view })
  }

  const onProjectCreated = async (id: string): Promise<void> => {
    setNewProjectOpen(false)
    const list = await window.cockpit.projects.list()
    setProjects(list)
    const p = list.find((x) => x.id === id)
    if (!p) return
    setSettingsOpen(false)
    // Sem a sessão automática: a entrevista abre a própria.
    restoreInfo.current[id] = { terminals: [] }
    openProject(p)
    sendRequest(id, { type: 'newProject' })
  }

  // Fechar passa pelo diálogo "onde parei", que também confirma o fim das sessões.
  const closeProject = (id: string): void => {
    if (openTabs.some((t) => t.id === id)) setNoteDialog({ projectId: id, closing: true })
  }

  const saveResumeNote = (id: string, text: string): void => {
    void window.cockpit.resumeNotes.set(id, text).then(setResumeNotes)
  }

  const closeNow = (id: string): void => {
    const idx = openTabs.findIndex((t) => t.id === id)
    const next = openTabs.filter((t) => t.id !== id)
    delete terminals.current[id]
    delete restoreInfo.current[id]
    setClaudeTabs((m) => {
      const { [id]: _gone, ...rest } = m
      void _gone
      return rest
    })
    setOpenTabs(next)
    if (active === id) setActive(next[Math.max(0, idx - 1)]?.id ?? 'home')
  }

  const startFresh = (): void => {
    setToast(null)
    terminals.current = {}
    restoreInfo.current = {}
    setOpenTabs([])
    setActive('home')
    window.cockpit.state.clearSession()
  }

  const dismissToast = useCallback(() => setToast(null), [])

  const togglePin = (p: ProjectInfo): void => {
    void window.cockpit.state.setPinned(p.id, !pinned.includes(p.id)).then(setPinned)
  }

  const cycleTab = (dir: number): void => {
    const order = [...FIXED_TABS, ...openTabs.map((t) => t.id)]
    const i = order.indexOf(active)
    setSettingsOpen(false)
    setActive(order[(i + dir + order.length) % order.length])
  }

  const activeProject = openTabs.find((t) => t.id === active)
  const timer = activeProject && !showSetup ? { name: activeProject.name, seconds: time.today[activeProject.id] ?? 0 } : null

  // ---------- Claude: estados das sessões e avisos ----------

  const claudeTabsRef = useRef(claudeTabs)
  claudeTabsRef.current = claudeTabs
  const configRef = useRef(config)
  configRef.current = config
  const projectsRef = useRef(projects)
  projectsRef.current = projects

  useEffect(() => {
    void window.cockpit.claude.states().then((list) => setClaudeStates(Object.fromEntries(list.map((s) => [s.sessionId, s]))))
    return window.cockpit.claude.onState((s) => {
      setClaudeStates((prev) => {
        const before = prev[s.sessionId]?.state
        const waitingNow = s.state === 'waiting' || s.state === 'approval'
        const waitingBefore = before === 'waiting' || before === 'approval'
        // Um pedido de aprovação avisa mesmo que a sessão já estivesse esperando.
        const approvalNow = s.state === 'approval' && before !== 'approval'
        if (((waitingNow && !waitingBefore) || approvalNow) && configRef.current?.notifications) {
          const pid = Object.entries(claudeTabsRef.current).find(([, tabs]) => tabs.some((t) => t.sessionId === s.sessionId))?.[0]
          // Notifica só se você não está olhando para aquela sessão.
          if (pid && (!document.hasFocus() || activeRef.current !== pid)) {
            const name = projectsRef.current?.find((p) => p.id === pid)?.name ?? pid
            window.cockpit.notify.show({
              title: `Claude esperando você · ${name}`,
              body: s.state === 'approval' ? 'Pedindo aprovação para continuar.' : 'Terminou de responder.',
              tag: `${pid}::${s.sessionId}`,
              project: name,
              kind: s.state === 'approval' ? 'approval' : 'done'
            })
          }
        }
        return { ...prev, [s.sessionId]: s }
      })
    })
  }, [])

  const waitingProjects = new Set<string>()
  for (const [pid, tabs] of Object.entries(claudeTabs)) {
    if (tabs.some((t) => !t.exited && (claudeStates[t.sessionId]?.state === 'waiting' || claudeStates[t.sessionId]?.state === 'approval'))) {
      waitingProjects.add(pid)
    }
  }

  // ---------- Paleta de comandos ----------

  const [paletteOpen, setPaletteOpen] = useState(false)
  const [recentPalette, setRecentPalette] = useState<string[]>([])
  const [requests, setRequests] = useState<Record<string, ProjectRequest>>({})
  const [projectCommands, setProjectCommands] = useState<Record<string, { commands: ProjectCommand[]; running: CommandId[] }>>({})
  const nonce = useRef(0)

  const sendRequest = useCallback((projectId: string, req: ProjectRequestBody) => {
    nonce.current++
    setRequests((r) => ({ ...r, [projectId]: { ...req, nonce: nonce.current } as ProjectRequest }))
  }, [])

  const onCommandsChange = useCallback((projectId: string, commands: ProjectCommand[], running: CommandId[]) => {
    setProjectCommands((m) => ({ ...m, [projectId]: { commands, running } }))
  }, [])

  // Clique na notificação do Windows: foca o projeto e a sessão.
  useEffect(
    () =>
      window.cockpit.notify.onClick((tag) => {
        const [pid, sid] = tag.split('::')
        if (!pid) return
        setSettingsOpen(false)
        setActive(pid)
        if (sid) sendRequest(pid, { type: 'focusSession', sessionId: sid })
      }),
    [sendRequest]
  )

  const sessionsForPrompt: Record<string, ClaudeSessionRef[]> = {}
  for (const [pid, tabs] of Object.entries(claudeTabs)) {
    const alive = tabs.filter((t) => !t.exited)
    sessionsForPrompt[pid] = alive.map((t, i) => ({
      sessionId: t.sessionId,
      title: alive.length > 1 ? `${t.title} #${i + 1}` : `${t.title} (atual)`
    }))
  }

  const sendPrompt = (projectId: string, target: PromptTarget, text: string, openReview: boolean, sessionAgent?: string): void => {
    const isOpen = openTabs.some((t) => t.id === projectId)
    setSettingsOpen(false)
    if (!isOpen) {
      const p = projects?.find((x) => x.id === projectId)
      if (!p) return
      // Abre sem a sessão automática: a sessão nova recebe o prompt.
      restoreInfo.current[projectId] = { terminals: [] }
      openProject(p)
      sendRequest(projectId, { type: 'prompt', target: 'new', text, openReview, agent: sessionAgent })
      return
    }
    setActive(projectId)
    sendRequest(projectId, { type: 'prompt', target, text, openReview, agent: target === 'new' ? sessionAgent : undefined })
  }

  // Atalhos globais (configuráveis), tratados num único lugar. Funcionam inclusive com o foco no terminal.
  const shortcuts = config?.shortcuts ?? DEFAULT_SHORTCUTS
  const shortcutHandler = useRef<(e: KeyboardEvent) => void>(() => undefined)
  shortcutHandler.current = (e: KeyboardEvent): void => {
    if (screen !== 'main' || shortcutCapture.active) return
    const action = matchShortcut(e, shortcuts)
    if (!action) return
    const ap = activeProject && !showSetup ? activeProject : null
    // Atalhos de projeto sem projeto ativo: deixa a tecla seguir normalmente.
    if ((action === 'review' || action === 'newClaude') && !ap) return
    e.preventDefault()
    e.stopPropagation()
    if (action === 'palette') setPaletteOpen((o) => !o)
    else if (action === 'browser') window.cockpit.browser.open()
    else if (action === 'settings') setSettingsOpen((o) => !o)
    else if (action === 'focus') toggleFocus(pomodoro, ap?.id ?? null)
    else if (action === 'capture') window.cockpit.capture.open()
    else if (action === 'nextTab') cycleTab(1)
    else if (action === 'prevTab') cycleTab(-1)
    else if (action === 'review' && ap) sendRequest(ap.id, { type: 'toggleReview' })
    else if (action === 'newClaude' && ap) sendRequest(ap.id, { type: 'claude' })
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => shortcutHandler.current(e)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  /** Abertos, depois fixados, depois por último acesso. */
  const orderedProjects = [...(projects ?? [])].sort((a, b) => {
    const rank = (p: ProjectInfo): number => (openTabs.some((t) => t.id === p.id) ? 0 : pinned.includes(p.id) ? 1 : 2)
    return rank(a) - rank(b) || (lastOpened[b.id] ?? 0) - (lastOpened[a.id] ?? 0)
  })

  const paletteItems: PaletteItem[] = []
  if (paletteOpen) {
    const ap = activeProject && !showSetup ? activeProject : null
    if (ap) {
      const pc = projectCommands[ap.id]
      for (const c of pc?.commands ?? []) {
        const running = pc?.running.includes(c.id)
        paletteItems.push({
          id: `cmd:${ap.id}:${c.id}`,
          group: 'command',
          label: c.label,
          keywords: `${c.command} ${c.source}`,
          icon: '>',
          meta: running ? 'rodando' : c.command,
          run: () => sendRequest(ap.id, { type: 'command', commandId: c.id })
        })
      }
    }
    const openIds = new Set(openTabs.map((t) => t.id))
    for (const p of orderedProjects) {
      paletteItems.push({
        id: `project:${p.id}`,
        group: 'project',
        label: p.name,
        keywords: `${p.description} ${p.tags.join(' ')}`,
        icon: p.initials,
        meta: openIds.has(p.id) ? 'aberto' : pinned.includes(p.id) ? 'fixado' : undefined,
        run: () => {
          setSettingsOpen(false)
          openProject(p)
        }
      })
    }
    if (!vaultIndex) {
      paletteItems.push({
        id: 'note:none',
        group: 'note',
        label: 'Configure a pasta do vault para buscar notas',
        icon: '#',
        disabled: true,
        run: () => undefined
      })
    } else if (!ap) {
      paletteItems.push({
        id: 'note:no-project',
        group: 'note',
        label: 'Abra um projeto para ver notas do vault',
        icon: '#',
        disabled: true,
        run: () => undefined
      })
    } else {
      // Mais recentes primeiro (a lista vazia da paleta mostra as do topo).
      const notes = [...vaultIndex.notes].sort((a, b) => b.mtime - a.mtime)
      for (const n of notes) {
        const folder = n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : ''
        paletteItems.push({
          id: `note:${n.path}`,
          group: 'note',
          label: n.title,
          keywords: `${folder} ${n.tags.join(' ')}`,
          icon: '#',
          meta: folder || undefined,
          run: () => sendRequest(ap.id, { type: 'note', path: n.path })
        })
      }
    }
    const action = (id: string, label: string, run: () => void, shortcut?: string, keywords?: string): void => {
      paletteItems.push({ id: `action:${id}`, group: 'action', label, run, shortcut, keywords, icon: '*' })
    }
    if (ap) {
      action('claude', 'Nova sessão do Claude', () => sendRequest(ap.id, { type: 'claude' }), formatCombo(shortcuts.newClaude), 'terminal')
      action('finalize', 'Finalizar sessão do Claude', () => sendRequest(ap.id, { type: 'finalize' }), undefined, 'encerrar registrar fechar')
      action('shell', 'Novo PowerShell', () => sendRequest(ap.id, { type: 'shell' }), undefined, 'terminal pwsh shell')
      action('panels', 'Mostrar/esconder Vault e Docker', () => sendRequest(ap.id, { type: 'togglePanels' }), undefined, 'painéis layout')
      action('review', 'Revisão do git', () => sendRequest(ap.id, { type: 'openReview' }), formatCombo(shortcuts.review), 'commit diff alterações')
      action('features', 'Features do projeto', () => sendRequest(ap.id, { type: 'view', view: 'features' }), undefined, 'specs aprovar critérios sdd')
      action('security', 'Segurança do projeto', () => sendRequest(ap.id, { type: 'view', view: 'security' }), undefined, 'segredos vulnerabilidades gitleaks proteção')
      action(
        'pin',
        pinned.includes(ap.id) ? `Desafixar ${ap.name}` : `Fixar ${ap.name}`,
        () => togglePin(ap),
        undefined,
        'fixar alfinete'
      )
      action('resume-note', 'Anotar onde parei', () => setNoteDialog({ projectId: ap.id, closing: false }), undefined, 'nota retomar lembrete')
      action('close', `Fechar aba ${ap.name}`, () => closeProject(ap.id), undefined, 'fechar projeto')
    }
    action('home', 'Ir para Projetos', () => {
      setSettingsOpen(false)
      setActive('home')
    }, undefined, 'home inicio')
    const openToday = (tab: TodayTab) => (): void => {
      setSettingsOpen(false)
      setTodayTab(tab)
      setActive(TODAY)
    }
    action('today', 'Meu dia', openToday('day'), undefined, 'hoje tarefas pendências resumo standup')
    action('report', 'Relatório de tempo', openToday('report'), undefined, 'horas semana mês csv exportar')
    action(
      'focus',
      pomodoro.phase === 'focus' ? (pomodoro.endsAt !== null ? 'Pausar foco' : 'Continuar foco') : 'Começar foco (pomodoro)',
      () => toggleFocus(pomodoro, ap?.id ?? null),
      formatCombo(shortcuts.focus),
      'pomodoro timer foco'
    )
    if (pomodoro.phase !== 'idle') {
      action('focus-stop', pomodoro.phase === 'focus' ? 'Encerrar foco' : 'Pular pausa', () => window.cockpit.pomodoro.stop(), undefined, 'pomodoro parar')
    }
    action('capture', 'Captura rápida', () => window.cockpit.capture.open(), formatCombo(shortcuts.capture), 'nova tarefa todo anotar')
    action('next-tab', 'Próxima aba', () => {
      const order = [...FIXED_TABS, ...openTabs.map((t) => t.id)]
      setActive(order[(order.indexOf(active) + 1) % order.length])
    }, formatCombo(shortcuts.nextTab))
    action('browser', 'Abrir janela do navegador', () => window.cockpit.browser.open(), formatCombo(shortcuts.browser), 'browser chrome web')
    action('refresh', 'Atualizar lista de projetos', () => void loadProjects(), undefined, 'recarregar pasta')
    action('clone', 'Clonar projeto do GitHub', () => setCloneOpen(true), undefined, 'git clone repositório baixar link')
    action('new-project', 'Novo projeto (entrevista com o Claude)', () => setNewProjectOpen(true), undefined, 'criar começar planejar')
    action('create-repo', 'Novo repositório no GitHub', () => setCreateRepoOpen(true), undefined, 'criar novo repositório projeto github repo')
    action('settings', 'Configurações', () => setSettingsOpen(true), formatCombo(shortcuts.settings), 'pastas acento vault atalhos fonte')
  }

  return (
    <div className="app">
      <TitleBar
        openProjects={openTabs}
        active={settingsOpen ? '' : active}
        showTabs={screen === 'main'}
        timer={timer}
        pomodoro={
          screen === 'main' && config ? (
            <PomodoroWidget
              state={pomodoro}
              config={config.pomodoro}
              project={activeProject && !showSetup ? activeProject : null}
              combo={formatCombo(shortcuts.focus)}
            />
          ) : null
        }
        engine={screen === 'main' ? (docker?.engine ?? null) : null}
        onSelect={(id) => {
          setSettingsOpen(false)
          setActive(id)
        }}
        onClose={closeProject}
        onSettings={() => setSettingsOpen(true)}
        onPalette={screen === 'main' ? () => setPaletteOpen(true) : undefined}
        waiting={waitingProjects}
        paletteCombo={formatCombo(shortcuts.palette)}
      />

      {screen === 'main' && <ModelNotice projectId={openTabs.find((t) => t.id === active)?.id ?? null} />}
      {activeProject && !showSetup && resumeNotes[activeProject.id] && (
        <ResumeBanner
          note={resumeNotes[activeProject.id]}
          onEdit={() => setNoteDialog({ projectId: activeProject.id, closing: false })}
          onDismiss={() => saveResumeNote(activeProject.id, '')}
        />
      )}

      <div className="app-body">
        {showSetup && (
          <div className="view">
            <Setup
              initial={config}
              onSaved={onConfigSaved}
              onCancel={settingsOpen ? () => setSettingsOpen(false) : undefined}
              activeProjectId={openTabs.find((t) => t.id === active)?.id ?? null}
              initialSection={settingsSection}
            />
          </div>
        )}

        {screen === 'main' && config && (
          <>
            <div className="view" hidden={showSetup || active !== 'home'}>
              <Home
                projectsDir={config.projectsDir}
                projects={projects}
                openIds={openTabs.map((t) => t.id)}
                pinned={pinned}
                lastOpened={lastOpened}
                week={time.week}
                docker={docker}
                vault={vaultSummary}
                active={!showSetup && active === 'home'}
                alerts={alerts}
                onOpen={openProject}
                onOpenView={openView}
                onNewProject={() => setNewProjectOpen(true)}
                onTogglePin={togglePin}
                onSettings={() => setSettingsOpen(true)}
                onRefresh={() => void loadProjects()}
                onClone={() => setCloneOpen(true)}
                onCreateRepo={() => setCreateRepoOpen(true)}
              />
            </div>
            <div className="view" hidden={showSetup || active !== TODAY}>
              <TodayView
                active={!showSetup && active === TODAY}
                tab={todayTab}
                onTab={setTodayTab}
                projects={orderedProjects}
                hasVault={config.vaultDir !== ''}
                pomodoro={pomodoro}
                onOpen={openProject}
              />
            </div>
            {/* Projetos abertos ficam montados (escondidos) para manter as sessões vivas. */}
            {openTabs.map((p) => (
              <div key={p.id} className="view" hidden={showSetup || active !== p.id}>
                <ProjectView
                  project={p}
                  active={!showSetup && active === p.id}
                  accent={config.accent}
                  initialTerminals={restoreInfo.current[p.id]?.terminals}
                  initialCurrent={restoreInfo.current[p.id]?.current}
                  initialLayout={layouts[p.id]}
                  docker={docker}
                  onSessionsChange={(list, current) => onSessionsChange(p.id, list, current)}
                  onLayoutSaved={() => setSavedLayouts((s) => (s.has(p.id) ? s : new Set(s).add(p.id)))}
                  request={requests[p.id]}
                  vaultIndex={vaultIndex}
                  vaultDir={config.vaultDir}
                  vaultChange={vaultChange}
                  onOpenSettings={() => setSettingsOpen(true)}
                  claudeStates={claudeStates}
                  onClaudeTabs={(tabs) => setClaudeTabs((m) => ({ ...m, [p.id]: tabs }))}
                  onImplement={(note, origin) => setPrompt({ source: { kind: 'note', note, origin }, projectId: p.id })}
                  alerts={alerts[p.id]}
                  onAlertsChanged={loadAlerts}
                  onSendPr={(pr, items) => setPrompt({ source: { kind: 'pr', pr, items }, projectId: p.id })}
                  shortcuts={shortcuts}
                  terminalFont={{ family: config.terminalFontFamily, size: config.terminalFontSize }}
                  finalizeMessage={config.finalizeMessage}
                  onGitChange={(info) =>
                    setGitInfo((m) => {
                      if (!info) {
                        if (!(p.id in m)) return m
                        const { [p.id]: _gone, ...rest } = m
                        void _gone
                        return rest
                      }
                      const cur = m[p.id]
                      return cur && cur.branch === info.branch && cur.changed === info.changed ? m : { ...m, [p.id]: info }
                    })
                  }
                  onCommandsChange={(commands, running) => onCommandsChange(p.id, commands, running)}
                />
              </div>
            ))}
          </>
        )}

        {prompt && projects && (
          <PromptDialog
            source={prompt.source}
            projects={[...projects].sort((a, b) => {
              const rank = (x: ProjectInfo): number => (x.id === prompt.projectId ? 0 : openTabs.some((t) => t.id === x.id) ? 1 : 2)
              return rank(a) - rank(b) || a.name.localeCompare(b.name, 'pt-BR')
            })}
            defaultProjectId={prompt.projectId}
            sessionsByProject={sessionsForPrompt}
            onSend={sendPrompt}
            onClose={() => setPrompt(null)}
          />
        )}

        {noteDialog && (
          <ResumeNoteDialog
            projectName={projects?.find((p) => p.id === noteDialog.projectId)?.name ?? noteDialog.projectId}
            closing={noteDialog.closing}
            initial={resumeNotes[noteDialog.projectId]?.text ?? ''}
            onCancel={() => setNoteDialog(null)}
            onConfirm={(text) => {
              saveResumeNote(noteDialog.projectId, text)
              if (noteDialog.closing) closeNow(noteDialog.projectId)
              setNoteDialog(null)
            }}
          />
        )}

        {cloneOpen && config && <CloneDialog projectsDir={config.projectsDir} onCloned={(id) => void onCloned(id)} onClose={() => setCloneOpen(false)} />}
        {createRepoOpen && config && (
          <CreateRepoDialog projectsDir={config.projectsDir} onCreated={(id) => void onCloned(id)} onClose={() => setCreateRepoOpen(false)} />
        )}

        {newProjectOpen && config && (
          <NewProjectDialog projectsDir={config.projectsDir} onCreated={(id) => void onProjectCreated(id)} onClose={() => setNewProjectOpen(false)} />
        )}

        {paletteOpen && (
          <Palette
            items={paletteItems}
            recent={recentPalette}
            onUsed={(id) => setRecentPalette((r) => [id, ...r.filter((x) => x !== id)].slice(0, 20))}
            onClose={() => setPaletteOpen(false)}
          />
        )}

        {toast && (
          <Toast message={toast} onDismiss={dismissToast} action={{ label: 'começar do zero', onClick: startFresh }} />
        )}
      </div>

      <footer className="statusbar">
        {screen !== 'main' ? (
          <span>configure as pastas para começar</span>
        ) : activeProject && !showSetup ? (
          <>
            <span className="strong">⎇ {gitInfo[activeProject.id]?.branch ?? activeProject.branch ?? 'sem git'}</span>
            {gitInfo[activeProject.id] && (
              <span>
                {gitInfo[activeProject.id].changed} {gitInfo[activeProject.id].changed === 1 ? 'alterado' : 'alterados'}
              </span>
            )}
            <span>{activeProject.path}</span>
            <span className="spacer" />
            <VaultMcpLabel projectId={activeProject.id} />
            <GraphLabel
              projectId={activeProject.id}
              onInstall={() => {
                const ok = window.confirm(
                  `Instalar o CodeGraph (grafo do codebase para os agentes)?

O comando abaixo roda num PowerShell deste projeto:
${CODEGRAPH_INSTALL}

Sem Node/npm, use o instalador oficial:
${CODEGRAPH_INSTALL_PS}

Depois, clique em "verificar" no rodapé.`
                )
                if (ok) sendRequest(activeProject.id, { type: 'shellCommand', text: CODEGRAPH_INSTALL })
              }}
              onAgents={() => {
                setSettingsSection('grafo')
                setSettingsOpen(true)
              }}
            />
            <EngineLabel docker={docker} />
            {vaultSummary?.name && <span>vault: {vaultSummary.name}</span>}
            <span>{savedLayouts.has(activeProject.id) ? `layout salvo: ${activeProject.name}` : 'layout padrão'}</span>
          </>
        ) : active === TODAY && !showSetup ? (
          <>
            <span>tarefas, tempo e commits de todos os projetos</span>
            <span className="spacer" />
            <span>captura rápida: {config?.quickCapture ? formatCombo(shortcuts.capture) : 'desligada'}</span>
          </>
        ) : (
          <>
            <span>clique num projeto para abrir em nova aba · terminal já na pasta do projeto</span>
            <span className="spacer" />
            <span>{projects ? `${projects.length} projetos` : ''}</span>
            <EngineLabel docker={docker} />
          </>
        )}
      </footer>
    </div>
  )
}
