import { initialVaultMode, type VaultMode } from '@shared/vaultMode'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DEFAULT_LAYOUT,
  type CommandId,
  type DockerSummary,
  type PanelLayout,
  type ProjectCommand,
  type ProjectInfo,
  type SavedTerminal,
  type BoardKind,
  type SessionKind,
  type VaultChange,
  type VaultIndex,
  type VaultNote,
  type ClaudeSessionState,
  type ClaudeState,
  type GitStatus,
  type TestResult,
  type PullRequestDetail,
  type AgentInfo
} from '@shared/ipc'
import { agentMention } from '@shared/agents'
import type { ProjectAlerts } from '@shared/sdd'
import { PLANNER_AGENT } from '@shared/sdd'
import { adjustSpecPrompt, closeFeaturePrompt, fixFindingPrompt, newProjectPrompt, PLAN_FEATURE_PROMPT, FIRST_FEATURE_PROMPT, RESUME_FEATURE_PROMPT, RESUME_PROJECT_PROMPT, SAVE_DRAFT_PROMPT } from '../sddPrompts'
import { FeaturesView } from './FeaturesView'
import { SecurityView } from './SecurityView'
import { NewProjectView } from './NewProjectView'
import { PlanFeatureView } from './PlanFeatureView'
import type { BoardProps } from './InterviewBoard'
import { ChevronIcon, CloseIcon, DraftIcon, FeaturesIcon, ShieldIcon, DockerIcon, GitIcon, GlobeIcon, SidePanelIcon, TerminalIcon, VaultIcon, PrIcon } from './Icons'
import { TerminalPane } from './TerminalPane'
import { DockerPanel } from './DockerPanel'
import { CommandStrip, type CommandState } from './CommandStrip'
import { SshDialog } from './SshDialog'
import { VaultPanel } from './VaultPanel'
import { TodoPanel } from './TodoPanel'
import { PullRequestsPanel, type PrSendItem } from './PullRequestsPanel'
import { ReviewView } from './ReviewView'
import { finalizeReducer, runFinalizeExit, FINALIZE_CLOSE_DELAY_MS, type FinalizeEvent, type FinalizePhase } from '../finalize'
import { formatCombo, type ShortcutMap } from '@shared/shortcuts'
import { Toast } from './Toast'
import { promptRoute } from '../promptRoute'
import { chatSessionKey } from '../chatSession'
import type { ProjectRequest } from '../requests'

type ViewMode = 'workspace' | 'review' | 'prs' | 'features' | 'security' | 'project' | 'planning'

/** Marca de direção esquerda→direita (para textos cortados com direction: rtl). */
const LRM = String.fromCharCode(0x200e)

/** Entrevistas: o quadro ocupa a tela e o terminal só aparece se você pedir. */
const isBoardView = (v: ViewMode): boolean => v === 'project' || v === 'planning'
const isSddView = (v: ViewMode): boolean => v === 'features' || v === 'security' || isBoardView(v)

interface Session {
  key: number
  kind: SessionKind
  title: string
  cwd: string
  exited: boolean
  /** Sessão do Claude restaurada esperando o usuário escolher continuar ou começar nova conversa. */
  pending: boolean
  continueConversation: boolean
  commandId?: CommandId
  ptyId?: string
  /** URL local detectada na saída (abas de comando). */
  url?: string
  /** Id da conversa do Claude desta aba. */
  claudeSessionId?: string
  /** Abrir com `--resume claudeSessionId`. */
  resume?: boolean
  /** A conversa já recebeu prompt (dá para retomar). */
  hadPrompt?: boolean
  /** Prompt a colar assim que o Claude estiver pronto. */
  pendingPrompt?: string
  /** Abrir a revisão do git quando esta sessão terminar a próxima resposta. */
  reviewArm?: 'armed' | 'working'
  /** "Finalizar sessão" em andamento. */
  finalize?: FinalizePhase
  /** Esperando o MCP do Obsidian antes de criar o pty (só Claude). Com valor, o terminal não é montado. */
  obsidian?: 'checking' | 'waiting'
  /** Agente da sessão inteira (`--agent`). */
  agent?: string
  /** Entrevista respondida no quadro. */
  board?: BoardKind
  /** Muda para devolver o foco ao terminal. */
  focusNonce?: number
}

/** Espera máxima pelo MCP do Obsidian antes de abrir a sessão mesmo assim. */
const OBSIDIAN_WAIT_MS = 20_000
const OBSIDIAN_NOTE = 'Sessão aberta sem o MCP do Obsidian — use /mcp depois de abrir o Obsidian'

export interface ClaudeTab {
  sessionId: string
  title: string
  exited: boolean
}

interface Props {
  project: ProjectInfo
  active: boolean
  accent: string
  /** undefined = projeto aberto agora (inicia uma sessão do Claude); lista = sessão restaurada. */
  initialTerminals?: SavedTerminal[]
  initialCurrent?: number
  initialLayout?: PanelLayout
  docker: DockerSummary | null
  onSessionsChange: (terminals: SavedTerminal[], current: number) => void
  onLayoutSaved: () => void
  /** Pedido vindo da paleta de comandos. */
  request?: ProjectRequest
  /** Informa ao App os comandos do projeto e quais estão rodando (para a paleta). */
  onCommandsChange: (commands: ProjectCommand[], running: CommandId[]) => void
  vaultIndex: VaultIndex | null
  /** Pasta do vault configurada (vazia = sem vault): decide o modo inicial do painel. */
  vaultDir: string
  vaultChange: VaultChange | null
  onOpenSettings: () => void
  claudeStates: Record<string, ClaudeSessionState>
  /** Sessões do Claude desta aba de projeto (para o modal de prompt e os avisos). */
  onClaudeTabs: (tabs: ClaudeTab[]) => void
  onImplement: (note: VaultNote, origin: VaultMode) => void
  /** O que espera por você neste projeto (selos da barra lateral). */
  alerts?: ProjectAlerts
  onAlertsChanged: () => void
  /** Comentários de PR marcados para o Claude (abre o modal de prompt). */
  onSendPr: (pr: PullRequestDetail, items: PrSendItem[]) => void
  /** Branch e nº de arquivos alterados (rodapé). */
  onGitChange: (info: { branch: string | null; changed: number } | null) => void
  shortcuts: ShortcutMap
  terminalFont: { family: string; size: number }
  /** Texto enviado pelo botão "Finalizar sessão". */
  finalizeMessage: string
}

/** Cola texto no terminal (bracketed paste) e envia com Enter. */
function pasteAndSubmit(ptyId: string, text: string): void {
  window.cockpit.pty.write(ptyId, `\x1b[200~${text.replace(/\r\n/g, '\n')}\x1b[201~`)
  setTimeout(() => window.cockpit.pty.write(ptyId, '\r'), 250)
}

/** Depois deste tempo sem o hook SessionStart, cola o prompt mesmo assim. */
const READY_FALLBACK_MS = 20_000

const MIN_TERMINAL = 420
const MIN_RIGHT = 280
const SPLIT = 14 // espaço entre painéis = área de arraste
const COLLAPSED_H = 40

/** Com agente, a aba mostra só ele; o nome completo fica no tooltip. */
function claudeTitle(name: string, agent?: string): string {
  return agent ? `claude · @${agent}` : `claude · ${name}`
}

export function ProjectView(props: Props): React.JSX.Element {
  const {
    project,
    active,
    accent,
    initialTerminals,
    initialCurrent,
    initialLayout,
    docker,
    onSessionsChange,
    onLayoutSaved,
    request,
    onCommandsChange,
    vaultIndex,
    vaultDir,
    vaultChange,
    onOpenSettings,
    claudeStates,
    onClaudeTabs,
    onImplement,
    alerts,
    onAlertsChanged,
    onSendPr,
    onGitChange,
    shortcuts,
    terminalFont,
    finalizeMessage
  } = props
  const [viewMode, setViewMode] = useState<ViewMode>('workspace')
  const sddMode = isSddView(viewMode)
  /** Terminal aberto ao lado do quadro da entrevista. */
  const [boardTerminal, setBoardTerminal] = useState(false)
  const chatHidden = isBoardView(viewMode) && !boardTerminal
  /** Terminal ou comando novo não aparece ao lado das telas SDD: volta à área de trabalho. */
  const leaveChat = useCallback(() => setViewMode((m) => (isSddView(m) ? 'workspace' : m)), [])
  /** Topo da coluna do terminal nas telas SDD (detalhe do achado, notas da spec). */
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const toggleView = (v: ViewMode) => (): void => setViewMode((m) => (m === v ? 'workspace' : v))
  // Badge de PRs: uma consulta leve da lista ao abrir o projeto; depois segue o painel.
  const [prCount, setPrCount] = useState<number | null>(null)
  useEffect(() => {
    let cancelled = false
    void window.cockpit.prs.list(project.id).then((r) => {
      if (!cancelled) setPrCount(r.ok ? r.data.items.length : null)
    })
    return () => {
      cancelled = true
    }
  }, [project.id])
  const [vaultRequest, setVaultRequest] = useState<{ path: string; nonce: number } | undefined>(undefined)
  const nextKey = useRef(1)

  const [sessions, setSessions] = useState<Session[]>(() =>
    (initialTerminals ?? []).map((t) => ({
      key: nextKey.current++,
      kind: t.kind,
      title: t.kind === 'claude' ? claudeTitle(project.name, t.agent) : 'pwsh',
      cwd: project.path,
      exited: false,
      pending: t.kind === 'claude',
      continueConversation: false,
      claudeSessionId: t.kind === 'claude' ? t.sessionId : undefined,
      hadPrompt: t.kind === 'claude' ? Boolean(t.hadPrompt) : undefined,
      agent: t.kind === 'claude' ? t.agent : undefined,
      board: t.kind === 'claude' ? t.board : undefined
    }))
  )
  const [current, setCurrent] = useState<number | null>(() => {
    if (!initialTerminals?.length) return null
    const idx = Math.min(initialCurrent ?? 0, initialTerminals.length - 1)
    return idx + 1 // as chaves começam em 1, na mesma ordem
  })

  // ---------- Obsidian garantido antes do Claude ----------
  const [obsidianNote, setObsidianNote] = useState(false)
  const [sshOpen, setSshOpen] = useState(false)
  const dismissObsidianNote = useCallback(() => setObsidianNote(false), [])

  /** Libera a aba para criar o pty. Aba fechada ou já liberada: nada acontece (nem aviso). */
  const releaseObsidian = useCallback((key: number, warn: boolean) => {
    setSessions((list) => {
      if (!list.some((x) => x.key === key && x.obsidian)) return list
      if (warn) setObsidianNote(true)
      return list.map((x) => (x.key === key ? { ...x, obsidian: undefined } : x))
    })
  }, [])

  /** Chamar com a aba já em obsidian: 'checking'. Falha do Obsidian nunca impede a sessão. */
  const gateObsidian = useCallback(
    (key: number) => {
      const pid = project.id
      void (async () => {
        try {
          const st = await window.cockpit.obsidian.status(pid)
          if (!st.configured || st.connected) return releaseObsidian(key, false)
          setSessions((list) => list.map((x) => (x.key === key && x.obsidian ? { ...x, obsidian: 'waiting' } : x)))
          const r = await window.cockpit.obsidian.waitReady(pid, OBSIDIAN_WAIT_MS)
          releaseObsidian(key, !r.connected)
        } catch {
          releaseObsidian(key, false)
        }
      })()
    },
    [project.id, releaseObsidian]
  )

  const addSession = useCallback(
    (kind: SessionKind, pendingPrompt?: string, reviewArm?: 'armed', agent?: string, board?: BoardKind) => {
      const key = nextKey.current++
      if (kind !== 'claude') {
        agent = undefined
        leaveChat()
      }
      const title = kind === 'claude' ? claudeTitle(project.name, agent) : 'pwsh'
      const claudeSessionId = kind === 'claude' ? crypto.randomUUID() : undefined
      const obsidian = kind === 'claude' ? ('checking' as const) : undefined
      setSessions((s) => [
        ...s,
        { key, kind, title, cwd: project.path, exited: false, pending: false, continueConversation: false, claudeSessionId, pendingPrompt, reviewArm, obsidian, agent, board }
      ])
      setCurrent(key)
      if (obsidian) gateObsidian(key)
    },
    [project.name, project.path, gateObsidian, leaveChat]
  )

  // ---------- Seletor de agente ----------

  const [agents, setAgents] = useState<AgentInfo[]>([])
  /** Agente das próximas sessões do Claude ('' = padrão). */
  const [newAgent, setNewAgent] = useState('')
  const refreshAgents = useCallback(() => {
    void window.cockpit.agents.list(project.id).then(setAgents, () => setAgents([]))
  }, [project.id])
  useEffect(refreshAgents, [refreshAgents])
  // Agente apagado do disco: volta para o padrão.
  useEffect(() => {
    if (newAgent && !agents.some((a) => a.name === newAgent)) setNewAgent('')
  }, [agents, newAgent])

  const newClaude = useCallback(() => addSession('claude', undefined, undefined, newAgent || undefined), [addSession, newAgent])

  /** Insere a menção no input do Claude (sem Enter) e devolve o foco ao terminal. */
  const insertMention = (s: Session, name: string): void => {
    if (!s.ptyId) return
    window.cockpit.pty.write(s.ptyId, `[200~${agentMention(name)}[201~`)
    update(s.key, { focusNonce: Date.now() })
  }

  // ---------- Claude: estados, avisos e prompts ----------

  const isWaiting = (s: Session): boolean => {
    const st = s.claudeSessionId ? claudeStates[s.claudeSessionId] : undefined
    return !s.exited && (st?.state === 'waiting' || st?.state === 'approval')
  }

  // hadPrompt vem dos hooks (UserPromptSubmit).
  useEffect(() => {
    setSessions((list) => {
      let changed = false
      const next = list.map((s) => {
        const st = s.claudeSessionId ? claudeStates[s.claudeSessionId] : undefined
        if (st?.hadPrompt && !s.hadPrompt) {
          changed = true
          return { ...s, hadPrompt: true }
        }
        return s
      })
      return changed ? next : list
    })
  }, [claudeStates])

  // Prompt pendente: cola quando o Claude estiver pronto (hook SessionStart) ou após o tempo de reserva.
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = []
    for (const s of sessions) {
      if (!s.pendingPrompt || !s.ptyId || s.exited) continue
      const st = s.claudeSessionId ? claudeStates[s.claudeSessionId] : undefined
      const send = (): void => {
        setSessions((list) => {
          const cur = list.find((x) => x.key === s.key)
          if (!cur?.pendingPrompt || !cur.ptyId) return list
          // PowerShell: digita o comando direto (sem bracketed paste).
          if (cur.kind === 'shell') window.cockpit.pty.write(cur.ptyId, `${cur.pendingPrompt}\r`)
          else pasteAndSubmit(cur.ptyId, cur.pendingPrompt)
          return list.map((x) => (x.key === s.key ? { ...x, pendingPrompt: undefined } : x))
        })
      }
      if (st?.ready || s.kind === 'shell') send()
      // Com o terminal escondido, colar às cegas poderia responder a um aviso (confiar na pasta) sem você ver.
      else if (s.board && chatHidden) continue
      else timers.push(setTimeout(send, READY_FALLBACK_MS))
    }
    return () => timers.forEach(clearTimeout)
  }, [sessions, claudeStates, chatHidden])

  // "Abrir revisão no final": armado → trabalhando → terminou = abre a revisão.
  useEffect(() => {
    let open = false
    setSessions((list) => {
      let changed = false
      const next = list.map((s) => {
        if (!s.reviewArm || !s.claudeSessionId) return s
        const st = claudeStates[s.claudeSessionId]?.state
        if (s.reviewArm === 'armed' && st === 'working') {
          changed = true
          return { ...s, reviewArm: 'working' as const }
        }
        if (s.reviewArm === 'working' && (st === 'waiting' || st === 'approval')) {
          changed = true
          open = true
          return { ...s, reviewArm: undefined }
        }
        return s
      })
      return changed ? next : list
    })
    if (open) setViewMode('review')
  }, [claudeStates])

  // ---------- Git ----------

  const [gitStatus, setGitStatus] = useState<GitStatus | null>(null)
  const [testResult, setTestResult] = useState<TestResult | null>(null)
  const refreshGit = useCallback(async () => {
    try {
      setGitStatus(await window.cockpit.git.status(project.id))
    } catch {
      setGitStatus(null)
    }
  }, [project.id])

  useEffect(() => {
    if (!active) return
    void refreshGit()
    const t = setInterval(() => void refreshGit(), 5_000)
    const onFocus = (): void => void refreshGit()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(t)
      window.removeEventListener('focus', onFocus)
    }
  }, [active, refreshGit])

  const gitCb = useRef(onGitChange)
  gitCb.current = onGitChange
  const gitKey = gitStatus?.isRepo ? `${gitStatus.branch}|${gitStatus.files.length}` : ''
  useEffect(() => {
    if (!gitKey) gitCb.current(null)
    else {
      const [branch, n] = gitKey.split('|')
      gitCb.current({ branch, changed: Number(n) })
    }
  }, [gitKey])

  useEffect(() => {
    void window.cockpit.tests.last(project.id).then(setTestResult)
    return window.cockpit.tests.onChanged((pid, r) => {
      if (pid === project.id) setTestResult(r)
    })
  }, [project.id])


  /** Sessão do Claude que recebe o "pedir ajuste": a atual, senão a primeira aberta. */
  /** Aba à vista: ao lado das telas SDD só aparecem conversas do Claude. */
  const shownKey = sddMode ? chatSessionKey(sessions, current) : current
  const adjustSession = (): Session | undefined => {
    // Inclui abas aguardando o Obsidian: o prompt fica guardado até o pty nascer.
    const alive = sessions.filter((s) => s.kind === 'claude' && !s.exited && !s.pending && (s.ptyId || s.obsidian))
    return alive.find((s) => s.key === shownKey) ?? alive[0]
  }

  /** Guarda o prompt na aba; o efeito de pendingPrompt cola quando o Claude estiver pronto. */
  const queuePrompt = (key: number, text: string, arm?: 'armed'): void => {
    setCurrent(key)
    setSessions((list) => list.map((x) => (x.key === key ? { ...x, pendingPrompt: text, ...(arm ? { reviewArm: arm } : {}) } : x)))
  }

  const sendAdjust = (text: string): void => {
    const s = adjustSession()
    const route = promptRoute(s)
    if (route === 'paste' && s?.ptyId) pasteAndSubmit(s.ptyId, text)
    else if (route === 'queue' && s) queuePrompt(s.key, text)
    else addSession('claude', text)
  }

  // ---------- Quadro da entrevista ----------

  const boardKind: BoardKind = viewMode === 'planning' ? 'feature' : 'project'
  const boardChats = sessions.filter((s) => s.kind === 'claude' && s.board === boardKind && s.claudeSessionId)
  const boardSession = boardChats.filter((s) => !s.exited).at(-1) ?? boardChats.at(-1)

  // Perguntas vão para o quadro, menos enquanto você responde pelo terminal ao lado dele.
  const boardIds = sessions.flatMap((s) => (s.board && s.claudeSessionId ? [s.claudeSessionId] : [])).join(' ')
  const boardAsks = !(isBoardView(viewMode) && boardTerminal)
  useEffect(() => {
    for (const id of boardIds.split(' ')) if (id) void window.cockpit.claude.board(id, boardAsks)
  }, [boardIds, boardAsks])

  const startPrompt = boardKind === 'feature' ? PLAN_FEATURE_PROMPT : newProjectPrompt(project.name)
  const resumePrompt = boardKind === 'feature' ? RESUME_FEATURE_PROMPT : RESUME_PROJECT_PROMPT
  /** Reabre a conversa desta aba e pede para seguir de onde parou. */
  const continueBoard = (): void => {
    const s = boardSession
    if (!s) return
    const talked = Boolean(s.hadPrompt)
    // Chave nova: o terminal antigo desta aba já terminou.
    const key = nextKey.current++
    setSessions((list) =>
      list.map((x) =>
        x.key === s.key
          ? { ...x, key, ptyId: undefined, pending: false, exited: false, resume: talked, claudeSessionId: talked ? x.claudeSessionId : crypto.randomUUID(), pendingPrompt: talked ? resumePrompt : startPrompt, obsidian: 'checking' as const }
          : x
      )
    )
    setCurrent(key)
    gateObsidian(key)
  }
  const boardProps: BoardProps = {
    chat: boardSession?.claudeSessionId
      ? { sessionId: boardSession.claudeSessionId, pending: boardSession.pending, exited: boardSession.exited, obsidian: Boolean(boardSession.obsidian), state: claudeStates[boardSession.claudeSessionId] }
      : null,
    terminal: boardTerminal,
    onTerminal: (show) => {
      if (show && boardSession) setCurrent(boardSession.key)
      setBoardTerminal(show)
    },
    onReply: (text) => boardSession?.ptyId && pasteAndSubmit(boardSession.ptyId, text),
    onContinue: continueBoard
  }
  /** Com pergunta aberta, o pedido vai como resposta dela: texto colado ficaria na fila. */
  const saveDraft = (): void => {
    const s = boardSession
    const ask = s?.claudeSessionId ? claudeStates[s.claudeSessionId]?.ask : null
    if (s?.claudeSessionId && ask) void window.cockpit.claude.answer(s.claudeSessionId, ask.id, Object.fromEntries(ask.questions.map((q) => [q.question, SAVE_DRAFT_PROMPT])), [])
    else if (s?.ptyId && !s.exited) pasteAndSubmit(s.ptyId, SAVE_DRAFT_PROMPT)
  }
  const openBoard = (kind: BoardKind): void => {
    setBoardTerminal(false)
    setViewMode(kind === 'feature' ? 'planning' : 'project')
  }

  const openNote = (path: string): void => {
    setViewMode('workspace')
    setLayout({ rightHidden: false, vaultCollapsed: false, vaultMode: 'vault' })
    setVaultRequest({ path, nonce: Date.now() })
  }

  const planFeature = (prompt = PLAN_FEATURE_PROMPT): void => {
    openBoard('feature')
    addSession('claude', prompt, undefined, agents.some((a) => a.name === PLANNER_AGENT) ? PLANNER_AGENT : undefined, 'feature')
  }

  const implementSpec = (path: string): void => {
    void window.cockpit.vault.note(path).then((note) => note && onImplement(note, 'vault'))
  }

  // Informa ao App as abas do Claude deste projeto.
  const claudeTabsCb = useRef(onClaudeTabs)
  claudeTabsCb.current = onClaudeTabs
  const claudeTabsKey = sessions
    .filter((s) => s.kind === 'claude' && s.claudeSessionId && !s.pending)
    .map((s) => `${s.claudeSessionId}|${s.title}|${s.exited}`)
    .join(';')
  useEffect(() => {
    claudeTabsCb.current(
      claudeTabsKey
        ? claudeTabsKey.split(';').map((x) => {
            const [sessionId, title, exited] = x.split('|')
            return { sessionId, title, exited: exited === 'true' }
          })
        : []
    )
  }, [claudeTabsKey])

  // ---------- Comandos do projeto ----------

  const [commands, setCommands] = useState<ProjectCommand[]>([])
  const [detected, setDetected] = useState<string[]>([])

  useEffect(() => {
    void window.cockpit.commands.list(project.id).then((r) => {
      setCommands(r.commands)
      setDetected(r.detected)
    })
  }, [project.id])

  /**
   * Cada comando roda numa aba própria. Rodando: foca a aba. Já terminou:
   * substitui a aba antiga por uma nova execução.
   */
  const runCommand = useCallback(
    (commandId: CommandId, label?: string) => {
      leaveChat()
      setSessions((list) => {
        const existing = [...list].reverse().find((x) => x.commandId === commandId)
        if (existing && !existing.exited) {
          setCurrent(existing.key)
          return list
        }
        const key = nextKey.current++
        const title = label ?? commandId.split(':').slice(1).join(':')
        const fresh: Session = {
          key,
          kind: 'command',
          title,
          cwd: project.path,
          exited: false,
          pending: false,
          continueConversation: false,
          commandId
        }
        setCurrent(key)
        if (existing) return list.map((x) => (x.key === existing.key ? fresh : x))
        return [...list, fresh]
      })
    },
    [project.path, leaveChat]
  )

  const stopCommand = (commandId: CommandId): void => {
    const s = [...sessions].reverse().find((x) => x.commandId === commandId && !x.exited)
    if (s?.ptyId) window.cockpit.pty.kill(s.ptyId)
  }

  const commandStates: Record<CommandId, CommandState> = {}
  for (const s of sessions) {
    if (!s.commandId) continue
    const port = s.url?.match(/:(\d+)\//)?.[1] ?? null
    commandStates[s.commandId] = { running: !s.exited, port }
  }

  // Informa o App (paleta) sobre comandos e estados.
  const commandsCb = useRef(onCommandsChange)
  commandsCb.current = onCommandsChange
  const runningKey = Object.entries(commandStates)
    .filter(([, st]) => st.running)
    .map(([id]) => id)
    .join('|')
  useEffect(() => {
    commandsCb.current(commands, runningKey ? runningKey.split('|') : [])
  }, [commands, runningKey])

  // URL local detectada numa aba de comando → aviso para abrir.
  const [urlToast, setUrlToast] = useState<{ url: string; label: string } | null>(null)
  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions
  useEffect(
    () =>
      window.cockpit.pty.onUrl((ptyId, url) => {
        const s = sessionsRef.current.find((x) => x.ptyId === ptyId)
        if (!s) return
        setSessions((list) => list.map((x) => (x.key === s.key ? { ...x, url } : x)))
        setUrlToast({ url, label: s.title })
      }),
    []
  )
  const dismissUrlToast = useCallback(() => setUrlToast(null), [])

  // Projeto aberto agora (não restaurado): já inicia uma sessão do Claude.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    if (initialTerminals === undefined) addSession('claude')
  }, [addSession, initialTerminals])

  const update = (key: number, patch: Partial<Session>): void =>
    setSessions((s) => s.map((x) => (x.key === key ? { ...x, ...patch } : x)))

  const closeSession = (key: number): void => {
    const idx = sessions.findIndex((x) => x.key === key)
    const next = sessions.filter((x) => x.key !== key)
    if (current === key) {
      const neighbor = next[Math.min(idx, next.length - 1)]
      setCurrent(neighbor ? neighbor.key : null)
    }
    setSessions(next)
  }

  /** Fecha a aba a partir de um timer: lê a lista atual (não a do render em que o timer nasceu). */
  const closeSessionLater = (key: number): void => {
    setSessions((list) => {
      const idx = list.findIndex((x) => x.key === key)
      if (idx < 0) return list
      const next = list.filter((x) => x.key !== key)
      const neighbor = next[Math.min(idx, next.length - 1)]
      setCurrent((cur) => (cur === key ? (neighbor ? neighbor.key : null) : cur))
      return next
    })
  }

  // ---------- Grafo do codebase ----------

  // Abrir o projeto cria o índice do CodeGraph na primeira vez (o main ignora se não houver CLI ou git).
  useEffect(() => {
    void window.cockpit.graph.ensure(project.id)
  }, [project.id])

  // ---------- Finalizar sessão ----------

  const [finalizeNote, setFinalizeNote] = useState<string | null>(null)
  const dismissFinalizeNote = useCallback(() => setFinalizeNote(null), [])
  const closeTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const exitSent = useRef(new Set<number>())
  const prevClaude = useRef<Record<string, ClaudeState>>({})

  const dispatchFinalize = useCallback((key: number, ev: FinalizeEvent) => {
    setSessions((list) => {
      let changed = false
      const next = list.map((s) => {
        if (s.key !== key || !s.finalize) return s
        const f = finalizeReducer(s.finalize, ev)
        if (f === s.finalize) return s
        changed = true
        return { ...s, finalize: f }
      })
      return changed ? next : list
    })
  }, [])

  const finalizeBusy = (s: Session): boolean => s.finalize === 'sent' || s.finalize === 'suspended' || s.finalize === 'closing'

  const canFinalize = (s: Session | undefined): s is Session => {
    if (!s || s.kind !== 'claude' || !s.ptyId || s.exited || s.pending || finalizeBusy(s)) return false
    const st = s.claudeSessionId ? claudeStates[s.claudeSessionId]?.state : undefined
    return st !== 'working' && st !== 'approval'
  }

  const startFinalize = (key: number | null): void => {
    const s = sessions.find((x) => x.key === key)
    if (!canFinalize(s)) return
    pasteAndSubmit(s.ptyId!, finalizeMessage)
    const hooked = s.claudeSessionId ? claudeStates[s.claudeSessionId]?.hooked : false
    if (hooked) update(s.key, { finalize: 'sent' })
    else setFinalizeNote('Registro enviado; feche a aba quando terminar.')
  }

  // Estados do Claude (hooks) → eventos da finalização. Só mudanças contam.
  useEffect(() => {
    const prev = prevClaude.current
    setSessions((list) => {
      let changed = false
      const next = list.map((s) => {
        if (!s.claudeSessionId || !s.finalize) return s
        const st = claudeStates[s.claudeSessionId]
        if (!st || st.state === prev[s.claudeSessionId]) return s
        let ev: FinalizeEvent | null = null
        if (st.state === 'exited') ev = { type: 'exited' }
        else if (st.state === 'approval') ev = { type: 'approval' }
        else if (st.state === 'waiting') ev = st.notificationType ? { type: 'notification' } : { type: 'stop' }
        if (!ev) return s
        const f = finalizeReducer(s.finalize, ev)
        if (f === s.finalize) return s
        changed = true
        return { ...s, finalize: f }
      })
      return changed ? next : list
    })
    const snap: Record<string, ClaudeState> = {}
    for (const [id, st] of Object.entries(claudeStates)) snap[id] = st.state
    prevClaude.current = snap
  }, [claudeStates])

  // Efeitos de cada fase: timer do toast, /exit, fechar a aba.
  useEffect(() => {
    const timers = closeTimers.current
    for (const s of sessions) {
      if (s.finalize === 'closing' && !timers.has(s.key)) {
        timers.set(
          s.key,
          setTimeout(() => {
            timers.delete(s.key)
            dispatchFinalize(s.key, { type: 'timerElapsed' })
          }, FINALIZE_CLOSE_DELAY_MS)
        )
      } else if (s.finalize !== 'closing' && timers.has(s.key)) {
        clearTimeout(timers.get(s.key))
        timers.delete(s.key)
      }
      if (s.finalize === 'cancelled') {
        update(s.key, { finalize: undefined })
        setFinalizeNote(`Finalização cancelada; ${s.title} continua aberta.`)
      }
      if (s.finalize === 'done') {
        if (s.exited || !s.ptyId) {
          exitSent.current.delete(s.key)
          closeSession(s.key)
        } else if (!exitSent.current.has(s.key)) {
          exitSent.current.add(s.key)
          const ptyId = s.ptyId
          const key = s.key
          runFinalizeExit({
            write: (d) => window.cockpit.pty.write(ptyId, d),
            kill: () => window.cockpit.pty.kill(ptyId),
            close: () => {
              exitSent.current.delete(key)
              closeSessionLater(key)
            },
            schedule: (fn, ms) => setTimeout(fn, ms)
          })
        }
      }
    }
    for (const key of [...timers.keys()]) {
      if (!sessions.some((s) => s.key === key)) {
        clearTimeout(timers.get(key))
        timers.delete(key)
      }
    }
  }, [sessions])

  const closingSession = sessions.find((s) => s.finalize === 'closing')

  // Informa o App para salvar a sessão (sessões encerradas não voltam).
  const sessionsCb = useRef(onSessionsChange)
  sessionsCb.current = onSessionsChange
  useEffect(() => {
    // Abas de comando (compose) não são restauradas.
    const alive = sessions.filter((s) => !s.exited && s.kind !== 'command')
    const idx = alive.findIndex((s) => s.key === current)
    sessionsCb.current(
      alive.map((s) =>
        s.kind === 'claude' && s.claudeSessionId
          ? { kind: 'claude' as const, sessionId: s.claudeSessionId, hadPrompt: Boolean(s.hadPrompt), ...(s.agent ? { agent: s.agent } : {}), ...(s.board ? { board: s.board } : {}) }
          : { kind: s.kind as SavedTerminal['kind'] }
      ),
      Math.max(0, idx)
    )
  }, [sessions, current])


  // ---------- Layout ----------

  const [layout, setLayoutState] = useState<PanelLayout>(initialLayout ?? DEFAULT_LAYOUT)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const savedCb = useRef(onLayoutSaved)
  savedCb.current = onLayoutSaved

  const setLayout = useCallback(
    (patch: Partial<PanelLayout>) => {
      setLayoutState((prev) => {
        const next = { ...prev, ...patch }
        if (saveTimer.current) clearTimeout(saveTimer.current)
        saveTimer.current = setTimeout(() => {
          window.cockpit.state.setLayout(project.id, next)
          savedCb.current()
        }, 300)
        return next
      })
    },
    [project.id]
  )

  const workspaceRef = useRef<HTMLDivElement>(null)
  const rightColRef = useRef<HTMLDivElement>(null)
  const [workspaceWidth, setWorkspaceWidth] = useState(0)
  const [dragging, setDragging] = useState<null | 'x' | 'y'>(null)

  useEffect(() => {
    const el = workspaceRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWorkspaceWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const maxRight = Math.max(MIN_RIGHT, workspaceWidth - 2 * SPLIT - MIN_TERMINAL - SPLIT)
  const rightWidth = Math.min(Math.max(layout.rightWidth, MIN_RIGHT), maxRight)

  const startDrag = (axis: 'x' | 'y') => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const target = e.currentTarget
    target.setPointerCapture(e.pointerId)
    setDragging(axis)
    const onMove = (ev: PointerEvent): void => {
      if (axis === 'x' && workspaceRef.current) {
        const rect = workspaceRef.current.getBoundingClientRect()
        const w = rect.right - SPLIT - ev.clientX - SPLIT / 2
        setLayout({ rightWidth: Math.round(Math.min(Math.max(w, MIN_RIGHT), maxRight)) })
      } else if (axis === 'y' && rightColRef.current) {
        const rect = rightColRef.current.getBoundingClientRect()
        const ratio = (ev.clientY - rect.top - SPLIT / 2) / (rect.height - SPLIT)
        setLayout({ vaultRatio: Math.min(0.85, Math.max(0.15, ratio)) })
      }
    }
    const onUp = (ev: PointerEvent): void => {
      target.releasePointerCapture(ev.pointerId)
      target.removeEventListener('pointermove', onMove)
      target.removeEventListener('pointerup', onUp)
      target.removeEventListener('pointercancel', onUp)
      setDragging(null)
    }
    target.addEventListener('pointermove', onMove)
    target.addEventListener('pointerup', onUp)
    target.addEventListener('pointercancel', onUp)
  }

  const setVaultMode = useCallback((vaultMode: VaultMode) => setLayout({ vaultMode }), [setLayout])
  const bothOpen = !layout.vaultCollapsed && !layout.dockerCollapsed
  const vaultStyle: React.CSSProperties = layout.vaultCollapsed
    ? { flex: `0 0 ${COLLAPSED_H}px` }
    : bothOpen
      ? { flex: `${layout.vaultRatio} 1 0` }
      : { flex: '1 1 0' }
  const dockerStyle: React.CSSProperties = layout.dockerCollapsed
    ? { flex: `0 0 ${COLLAPSED_H}px` }
    : bothOpen
      ? { flex: `${1 - layout.vaultRatio} 1 0` }
      : { flex: '1 1 0' }

  const currentSession = sessions.find((s) => s.key === shownKey)
  const currentAsk = currentSession?.claudeSessionId ? claudeStates[currentSession.claudeSessionId]?.ask : null

  // ---------- Painel de baixo: Docker / To-do ----------

  const [todoPending, setTodoPending] = useState<number | null>(null)
  useEffect(() => {
    const load = (): void => void window.cockpit.todos.get(project.id).then((l) => setTodoPending(l.filter((t) => !t.done).length))
    load()
    return window.cockpit.todos.onChanged((c) => {
      if (c.projectId === project.id) load()
    })
  }, [project.id])
  const usesDocker = project.composeFile !== null || (docker?.projects[project.id]?.total ?? 0) > 0
  // Escolha salva no layout; sem escolha, Docker para quem usa Docker e To-do para o resto.
  const bottomTab: 'docker' | 'todo' = layout.bottomTab ?? (usesDocker ? 'docker' : 'todo')
  const bottomTabs = (
    <div className="panel-tabs" role="tablist" aria-label="Painel">
      {(['docker', 'todo'] as const).map((t) => (
        <button
          key={t}
          role="tab"
          aria-selected={bottomTab === t}
          className={`panel-tab ${bottomTab === t ? 'active' : ''}`}
          onClick={() => setLayout({ bottomTab: t, dockerCollapsed: false })}
        >
          {t === 'docker' ? 'Docker' : 'To-do'}
          {t === 'todo' && todoPending ? <span className="tab-count">{todoPending}</span> : null}
        </button>
      ))}
    </div>
  )

  // Pedidos da paleta de comandos.
  const lastNonce = useRef(0)
  useEffect(() => {
    if (!request || request.nonce === lastNonce.current) return
    lastNonce.current = request.nonce
    if (request.type === 'command') {
      const c = commands.find((x) => x.id === request.commandId)
      runCommand(request.commandId, c?.label)
    } else if (request.type === 'claude') newClaude()
    else if (request.type === 'finalize') startFinalize(shownKey)
    else if (request.type === 'shellCommand') addSession('shell', request.text)
    else if (request.type === 'shell') addSession('shell')
    else if (request.type === 'view') setViewMode(request.view)
    else if (request.type === 'newProject') {
      openBoard('project')
      addSession('claude', newProjectPrompt(project.name), undefined, undefined, 'project')
    }
    else if (request.type === 'togglePanels') setLayout({ rightHidden: !layout.rightHidden })
    else if (request.type === 'note') {
      setLayout({ rightHidden: false, vaultCollapsed: false })
      setVaultRequest({ path: request.path, nonce: request.nonce })
    } else if (request.type === 'prompt') {
      const arm = request.openReview ? ('armed' as const) : undefined
      setViewMode('workspace')
      if (request.target === 'new') addSession('claude', request.text, arm, request.agent)
      else {
        const s = sessions.find((x) => x.claudeSessionId === request.target && !x.exited)
        const route = promptRoute(s)
        if (route === 'paste' && s?.ptyId) {
          setCurrent(s.key)
          if (arm) setSessions((list) => list.map((x) => (x.key === s.key ? { ...x, reviewArm: arm } : x)))
          pasteAndSubmit(s.ptyId, request.text)
        } else if (route === 'queue' && s) queuePrompt(s.key, request.text, arm)
        else addSession('claude', request.text, arm)
      }
    } else if (request.type === 'openReview') {
      setViewMode('review')
    } else if (request.type === 'toggleReview') {
      setViewMode((m) => (m === 'review' ? 'workspace' : 'review'))
    } else if (request.type === 'focusSession') {
      const s = sessions.find((x) => x.claudeSessionId === request.sessionId)
      if (s) setCurrent(s.key)
      if (s?.board) openBoard(s.board)
    }
  }, [request, commands, runCommand, addSession, newClaude, setLayout, layout.rightHidden])

  return (
    <>
      <aside className="sidebar">
        <button
          className={`side-btn ${viewMode === 'workspace' ? 'active' : ''}`}
          aria-label="Terminal"
          title="Terminal"
          onClick={() => setViewMode('workspace')}
        >
          <TerminalIcon />
        </button>
        <button
          className="side-btn"
          aria-label="Vault"
          title="Mostrar painel Vault"
          onClick={() => setLayout({ rightHidden: false, vaultCollapsed: false })}
        >
          <VaultIcon />
        </button>
        <button
          className="side-btn"
          aria-label="Docker"
          title="Mostrar painel Docker"
          onClick={() => setLayout({ rightHidden: false, dockerCollapsed: false })}
        >
          <DockerIcon />
        </button>
        <button className="side-btn" aria-label="Abrir janela do navegador" title={`Abrir janela do navegador (${formatCombo(shortcuts.browser)})`} onClick={() => window.cockpit.browser.open()}>
          <GlobeIcon />
        </button>
        <button
          className={`side-btn git-btn ${viewMode === 'review' ? 'active' : ''}`}
          aria-label="Revisão do git"
          title={`Revisão do git (${formatCombo(shortcuts.review)})`}
          onClick={() => setViewMode((m) => (m === 'review' ? 'workspace' : 'review'))}
        >
          <GitIcon />
          {gitStatus?.isRepo && gitStatus.files.length > 0 && (
            <span className="side-badge">{gitStatus.files.length > 99 ? '99+' : gitStatus.files.length}</span>
          )}
        </button>
        <button
          className={`side-btn git-btn ${viewMode === 'prs' ? 'active' : ''}`}
          aria-label="PRs abertos"
          title="PRs abertos"
          onClick={() => setViewMode((m) => (m === 'prs' ? 'workspace' : 'prs'))}
        >
          <PrIcon />
          {prCount ? <span className="side-badge">{prCount > 99 ? '99+' : prCount}</span> : null}
        </button>
        <button className={`side-btn git-btn ${viewMode === 'features' || viewMode === 'planning' ? 'active' : ''}`} aria-label="Features" title="Features" onClick={toggleView('features')}>
          <FeaturesIcon />
          {alerts?.waiting ? <span className="side-badge warn">{alerts.waiting}</span> : null}
        </button>
        <button className={`side-btn git-btn ${viewMode === 'security' ? 'active' : ''}`} aria-label="Segurança" title="Segurança" onClick={toggleView('security')}>
          <ShieldIcon />
          {alerts && alerts.critical + alerts.secrets > 0 ? <span className="side-badge crit">{alerts.critical + alerts.secrets}</span> : null}
        </button>
        {(alerts?.draft || viewMode === 'project' || sessions.some((s) => s.board === 'project')) && (
          <button className={`side-btn ${viewMode === 'project' ? 'active' : ''}`} aria-label="Ficha do projeto novo" title="Ficha do projeto novo" onClick={toggleView('project')}>
            <DraftIcon />
          </button>
        )}
      </aside>

      {viewMode === 'review' && (
        <ReviewView
          project={project}
          status={gitStatus}
          testResult={testResult}
          adjustTarget={adjustSession()?.title ?? `claude · ${project.name} (nova)`}
          onRefresh={refreshGit}
          onAdjust={sendAdjust}
          onBack={() => setViewMode('workspace')}
        />
      )}
      {viewMode === 'prs' && (
        <PullRequestsPanel
          project={project}
          visible={active}
          onCount={setPrCount}
          onBack={() => setViewMode('workspace')}
          onSendToClaude={(pr, items) => onSendPr(pr, items)}
        />
      )}
      {viewMode === 'features' && (
        <FeaturesView
          project={project}
          visible={active}
          vaultChange={vaultChange}
          slot={slot}
          progressHidden={Boolean(layout.featuresProgressHidden)}
          onToggleProgress={() => setLayout({ featuresProgressHidden: !layout.featuresProgressHidden })}
          onPlan={() => planFeature()}
          onBoard={sessions.some((s) => s.board === 'feature' && !s.exited) ? () => openBoard('feature') : undefined}
          onAdjust={(spec, text) => sendAdjust(adjustSpecPrompt(spec, text))}
          onImplement={implementSpec}
          onClose={(path) => sendAdjust(closeFeaturePrompt(path))}
          onNote={openNote}
          onOpenSettings={onOpenSettings}
        />
      )}
      {viewMode === 'security' && (
        <SecurityView project={project} visible={active} vaultChange={vaultChange} slot={slot} onFix={(f) => sendAdjust(fixFindingPrompt(f))} onNote={openNote} onChanged={onAlertsChanged} />
      )}
      {viewMode === 'project' && (
        <NewProjectView project={project} visible={active} vaultChange={vaultChange} {...boardProps} onResume={(draft) => addSession('claude', draft ? resumePrompt : startPrompt, undefined, undefined, 'project')} onSave={saveDraft} onPlanFirst={() => planFeature(FIRST_FEATURE_PROMPT)} onNote={openNote} />
      )}
      {viewMode === 'planning' && <PlanFeatureView project={project} {...boardProps} onPlan={() => planFeature()} onBack={() => setViewMode('features')} />}
      {/* Fica montada (escondida) durante a revisão e os PRs para manter os terminais vivos. */}
      <div className={`workspace ${sddMode ? 'beside' : ''} ${dragging ? `dragging-${dragging}` : ''}`} ref={workspaceRef} hidden={viewMode !== 'workspace' && (!sddMode || chatHidden)}>
        {sddMode && <div className="side-slot" ref={setSlot} />}
        <section className="panel terminal-panel">
          <div className="panel-header">
            <span className="label">Terminal</span>
            <div className="session-tabs" role="tablist">
              {sessions.filter((s) => !sddMode || s.kind === 'claude').map((s) => (
                <button
                  key={s.key}
                  role="tab"
                  aria-selected={s.key === shownKey}
                  className={`session-tab ${s.key === shownKey ? 'active' : ''} ${s.exited ? 'exited' : ''}`}
                  title={s.agent ? `claude · ${project.name} · @${s.agent} (sessão inteira como o agente)` : undefined}
                  onClick={() => setCurrent(s.key)}
                  onAuxClick={(e) => e.button === 1 && closeSession(s.key)}
                >
                  {s.title}
                  {s.exited && <span className="badge">ENCERRADO</span>}
                  {!s.exited && finalizeBusy(s) && (
                    <span className="badge badge-wait" title="Finalizando: a aba fecha quando o Claude terminar de registrar">
                      FINALIZANDO
                    </span>
                  )}
                  {isWaiting(s) && (
                    <span
                      className="badge badge-wait"
                      title={
                        claudeStates[s.claudeSessionId!]?.state === 'approval' ? 'Claude pedindo aprovação' : 'Claude terminou e espera você'
                      }
                    >
                      AGUARDANDO
                    </span>
                  )}
                  <span
                    role="button"
                    tabIndex={-1}
                    aria-label={`Fechar ${s.title}`}
                    className="tab-close"
                    style={{ marginRight: 0 }}
                    onClick={(e) => {
                      e.stopPropagation()
                      closeSession(s.key)
                    }}
                  >
                    <CloseIcon size={9} />
                  </span>
                </button>
              ))}
            </div>
            <button
              className="new-session"
              onClick={newClaude}
              title={`Nova sessão do Claude${newAgent ? ` como @${newAgent}` : ''} (${formatCombo(shortcuts.newClaude)})`}
            >
              + claude
            </button>
            {agents.length > 0 && (
              <select
                className={`agent-select ${newAgent ? 'on' : ''}`}
                aria-label="Agente das novas sessões do Claude"
                title="Agente das novas sessões do Claude: a sessão inteira roda como ele (--agent)"
                value={newAgent}
                onMouseDown={refreshAgents}
                onChange={(e) => setNewAgent(e.target.value)}
              >
                <option value="">agente: padrão</option>
                {agents.map((a) => (
                  <option key={a.name} value={a.name} title={a.description || undefined}>
                    @{a.name}
                    {a.scope === 'project' ? ' (projeto)' : ''}
                  </option>
                ))}
              </select>
            )}
            {!sddMode && (
              <>
                <button className="new-session" onClick={() => addSession('shell')} title="Novo PowerShell">
                  + pwsh
                </button>
                <button className="new-session" onClick={() => setSshOpen(true)} title="Conectar por SSH a um servidor do projeto">
                  ssh
                </button>
              </>
            )}
            {sshOpen && (
              <SshDialog
                projectId={project.id}
                onClose={() => setSshOpen(false)}
                onConnect={(s) => {
                  setSshOpen(false)
                  runCommand(`ssh:${s.id}`, `ssh · ${s.label}`)
                }}
              />
            )}
            {currentSession?.kind === 'claude' && !currentSession.exited && currentSession.ptyId && agents.length > 0 && (
              <select
                className="agent-select"
                aria-label="Mencionar agente na mensagem"
                title="Mencionar um agente na próxima mensagem: o Claude delega só essa tarefa a ele (@agente)"
                value=""
                onMouseDown={refreshAgents}
                onChange={(e) => e.target.value && insertMention(currentSession, e.target.value)}
              >
                <option value="">@ mencionar</option>
                {agents.map((a) => (
                  <option key={a.name} value={a.name} title={a.description || undefined}>
                    @{a.name}
                  </option>
                ))}
              </select>
            )}
            {!sddMode && currentSession?.kind === 'claude' && !currentSession.exited && (
              <button
                className="new-session"
                disabled={!canFinalize(currentSession)}
                onClick={() => startFinalize(currentSession.key)}
                title="Finalizar sessão: envia a mensagem de finalização e fecha a aba quando o Claude terminar"
              >
                finalizar
              </button>
            )}
            <span className="cwd" title={currentSession?.cwd ?? project.path}>
              {LRM}
              {currentSession?.cwd ?? project.path}
            </span>
            {!sddMode && (
              <button
                className={`icon-btn ${layout.rightHidden ? '' : 'on'}`}
                aria-label={layout.rightHidden ? 'Mostrar painéis laterais' : 'Esconder painéis laterais'}
                aria-pressed={!layout.rightHidden}
                title={layout.rightHidden ? 'Mostrar Vault e Docker' : 'Esconder Vault e Docker'}
                onClick={() => setLayout({ rightHidden: !layout.rightHidden })}
              >
                <SidePanelIcon />
              </button>
            )}
          </div>

          {!sddMode && (
            <CommandStrip
              commands={commands}
              detected={detected}
              states={commandStates}
              onRun={(c) => runCommand(c.id, c.label)}
              onStop={(c) => stopCommand(c.id)}
              onAdd={async (label, command) => {
                const r = await window.cockpit.commands.addCustom(project.id, label, command)
                setCommands(r.commands)
                setDetected(r.detected)
              }}
              onRemove={(c) => {
                if (!window.confirm(`Remover o comando "${c.label}"?`)) return
                void window.cockpit.commands.removeCustom(project.id, c.id).then((r) => {
                  setCommands(r.commands)
                  setDetected(r.detected)
                })
              }}
            />
          )}

          {currentSession?.board && !currentSession.exited && !isBoardView(viewMode) && (
            <div className="board-notice" role="status">
              <span>{currentAsk ? 'O Claude fez uma pergunta no quadro da entrevista.' : 'Esta conversa é respondida no quadro da entrevista.'}</span>
              <button className="btn btn-primary" onClick={() => openBoard(currentSession.board!)}>
                {currentAsk ? 'Responder no quadro' : 'Abrir quadro'}
              </button>
              {currentAsk && (
                <button className="btn" onClick={() => void window.cockpit.claude.answer(currentSession.claudeSessionId!, currentAsk.id, null, [])}>
                  Responder aqui
                </button>
              )}
            </div>
          )}
          <div className="terminal-stack">
            {sessions.map((s) =>
              s.pending ? (
                <div key={s.key} className="terminal-resume" hidden={!(active && s.key === shownKey)}>
                  <span className="label" style={{ color: 'var(--accent)' }}>
                    Sessão do Claude restaurada
                  </span>
                  {s.claudeSessionId && !s.hadPrompt ? (
                    <>
                      <p>Esta aba não chegou a ter conversa. Começar uma sessão nova?</p>
                      <div className="row">
                        <button
                          className="btn btn-primary"
                          onClick={() => {
                            update(s.key, { pending: false, claudeSessionId: crypto.randomUUID(), resume: false, obsidian: 'checking' })
                            gateObsidian(s.key)
                          }}
                        >
                          iniciar sessão
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p>{s.claudeSessionId ? 'Retomar a conversa desta aba ou começar uma nova?' : 'Retomar a última conversa deste projeto ou começar uma nova?'}</p>
                      <div className="row">
                        <button
                          className="btn btn-primary"
                          onClick={() => {
                            update(
                              s.key,
                              s.claudeSessionId
                                ? { pending: false, resume: true, obsidian: 'checking' }
                                : { pending: false, continueConversation: true, obsidian: 'checking' }
                            )
                            gateObsidian(s.key)
                          }}
                        >
                          continuar conversa
                        </button>
                        <button
                          className="btn"
                          onClick={() => {
                            update(s.key, {
                              pending: false,
                              continueConversation: false,
                              resume: false,
                              hadPrompt: false,
                              claudeSessionId: crypto.randomUUID(),
                              obsidian: 'checking'
                            })
                            gateObsidian(s.key)
                          }}
                        >
                          nova conversa
                        </button>
                      </div>
                      <span className="hint">
                        continuar executa{' '}
                        <code>{s.claudeSessionId ? `claude --resume ${s.claudeSessionId.slice(0, 8)}…` : 'claude --continue'}</code> na pasta do projeto
                      </span>
                    </>
                  )}
                </div>
              ) : s.obsidian === 'waiting' ? (
                <div key={s.key} className="terminal-resume" hidden={!(active && s.key === shownKey)}>
                  <span className="label" style={{ color: 'var(--accent)' }}>
                    aguardando Obsidian…
                  </span>
                  <p>O MCP do vault sobe com o Obsidian. A sessão abre sozinha quando ele estiver pronto (até 20 s).</p>
                  <div className="row">
                    <button className="btn" onClick={() => releaseObsidian(s.key, true)}>
                      abrir sem o vault
                    </button>
                  </div>
                </div>
              ) : s.obsidian === 'checking' ? (
                <div key={s.key} className="terminal-resume" hidden={!(active && s.key === shownKey)} />
              ) : (
                <TerminalPane
                  key={s.key}
                  projectId={project.id}
                  kind={s.kind}
                  continueConversation={s.continueConversation}
                  claudeSessionId={s.claudeSessionId}
                  resume={s.resume}
                  commandId={s.commandId}
                  agent={s.agent}
                  focusNonce={s.focusNonce}
                  accent={accent}
                  fontFamily={terminalFont.family}
                  fontSize={terminalFont.size}
                  visible={active && s.key === shownKey}
                  onCreated={(info) => update(s.key, { title: info.title, cwd: info.cwd, ptyId: info.id })}
                  onExit={() => {
                    update(s.key, { exited: true })
                    dispatchFinalize(s.key, { type: 'exited' })
                  }}
                  onUserInput={finalizeBusy(s) ? () => dispatchFinalize(s.key, { type: 'userInput' }) : undefined}
                  onError={() => update(s.key, { exited: true })}
                />
              )
            )}
            {!currentSession && (sddMode || sessions.length === 0) && (
              <div className="terminal-empty">
                <span>{sddMode ? 'Nenhuma conversa aberta.' : 'Nenhuma sessão aberta.'}</span>
                <div className="row">
                  <button className="btn" onClick={newClaude}>
                    nova sessão do Claude
                  </button>
                  {!sddMode && (
                    <button className="btn" onClick={() => addSession('shell')}>
                      novo PowerShell
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {!layout.rightHidden && (
          <>
            <div
              className="splitter splitter-x"
              role="separator"
              aria-orientation="vertical"
              aria-label="Redimensionar painéis"
              onPointerDown={startDrag('x')}
              onDoubleClick={() => setLayout({ rightWidth: DEFAULT_LAYOUT.rightWidth })}
            />
            <div className="right-col" ref={rightColRef} style={{ width: rightWidth }}>
              <VaultPanel
                project={project}
                index={vaultIndex}
                change={vaultChange}
                visible={active && !layout.vaultCollapsed}
                collapsed={layout.vaultCollapsed}
                style={vaultStyle}
                mode={initialVaultMode(layout.vaultMode, vaultDir)}
                onModeChange={setVaultMode}
                onToggleCollapse={() => setLayout({ vaultCollapsed: !layout.vaultCollapsed })}
                onOpenSettings={onOpenSettings}
                openRequest={vaultRequest}
                onImplement={onImplement}
              />

              {bothOpen ? (
                <div
                  className="splitter splitter-y"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Redimensionar Vault e Docker"
                  onPointerDown={startDrag('y')}
                  onDoubleClick={() => setLayout({ vaultRatio: DEFAULT_LAYOUT.vaultRatio })}
                />
              ) : (
                <div className="split-gap" />
              )}

              {bottomTab === 'docker' ? (
                <DockerPanel
                  project={project}
                  docker={docker}
                  visible={active && !layout.dockerCollapsed}
                  collapsed={layout.dockerCollapsed}
                  style={dockerStyle}
                  tabs={bottomTabs}
                  onToggleCollapse={() => setLayout({ dockerCollapsed: !layout.dockerCollapsed })}
                  onCommand={(id) => runCommand(id, id === 'compose:up' ? 'compose up' : 'compose down')}
                />
              ) : (
                <TodoPanel
                  projectId={project.id}
                  collapsed={layout.dockerCollapsed}
                  style={dockerStyle}
                  tabs={bottomTabs}
                  onToggleCollapse={() => setLayout({ dockerCollapsed: !layout.dockerCollapsed })}
                  onPendingChange={setTodoPending}
                />
              )}
              {layout.vaultCollapsed && layout.dockerCollapsed && <div style={{ flex: 1 }} />}
            </div>
          </>
        )}
        {closingSession && (
          <Toast
            message={`Fechando ${closingSession.title} em 5 s`}
            action={{ label: 'Cancelar', onClick: () => dispatchFinalize(closingSession.key, { type: 'cancel' }) }}
            onDismiss={() => dispatchFinalize(closingSession.key, { type: 'cancel' })}
            timeoutMs={FINALIZE_CLOSE_DELAY_MS + 5000}
          />
        )}
        {!closingSession && finalizeNote && <Toast message={finalizeNote} onDismiss={dismissFinalizeNote} />}
        {obsidianNote && <Toast message={OBSIDIAN_NOTE} onDismiss={dismissObsidianNote} />}
        {urlToast && (
          <Toast
            message={`${urlToast.label} ouvindo em ${urlToast.url}`}
            action={{
              label: 'abrir',
              onClick: () => {
                window.cockpit.browser.open(urlToast.url)
                setUrlToast(null)
              }
            }}
            onDismiss={dismissUrlToast}
            timeoutMs={15_000}
          />
        )}
      </div>
    </>
  )
}
