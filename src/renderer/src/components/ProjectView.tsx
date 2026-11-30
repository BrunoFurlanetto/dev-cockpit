import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DEFAULT_LAYOUT,
  type CommandId,
  type DockerSummary,
  type PanelLayout,
  type ProjectInfo,
  type SavedTerminal,
  type SessionKind
} from '@shared/ipc'
import { ChevronIcon, CloseIcon, DockerIcon, GitIcon, GlobeIcon, SidePanelIcon, TerminalIcon, VaultIcon } from './Icons'
import { TerminalPane } from './TerminalPane'
import { DockerPanel } from './DockerPanel'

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
}

const MIN_TERMINAL = 420
const MIN_RIGHT = 280
const SPLIT = 14 // espaço entre painéis = área de arraste
const COLLAPSED_H = 40

function claudeTitle(name: string): string {
  return `claude · ${name}`
}

export function ProjectView(props: Props): React.JSX.Element {
  const { project, active, accent, initialTerminals, initialCurrent, initialLayout, docker, onSessionsChange, onLayoutSaved } = props
  const nextKey = useRef(1)

  const [sessions, setSessions] = useState<Session[]>(() =>
    (initialTerminals ?? []).map((t) => ({
      key: nextKey.current++,
      kind: t.kind,
      title: t.kind === 'claude' ? claudeTitle(project.name) : 'pwsh',
      cwd: project.path,
      exited: false,
      pending: t.kind === 'claude',
      continueConversation: false
    }))
  )
  const [current, setCurrent] = useState<number | null>(() => {
    if (!initialTerminals?.length) return null
    const idx = Math.min(initialCurrent ?? 0, initialTerminals.length - 1)
    return idx + 1 // as chaves começam em 1, na mesma ordem
  })

  const addSession = useCallback(
    (kind: SessionKind) => {
      const key = nextKey.current++
      const title = kind === 'claude' ? claudeTitle(project.name) : 'pwsh'
      setSessions((s) => [...s, { key, kind, title, cwd: project.path, exited: false, pending: false, continueConversation: false }])
      setCurrent(key)
    },
    [project.name, project.path]
  )

  /** Comandos pré-definidos (compose up/down) rodam numa aba de terminal própria. */
  const addCommand = useCallback(
    (commandId: CommandId) => {
      const key = nextKey.current++
      const title = commandId.replace('-', ' ')
      setSessions((s) => [
        ...s,
        { key, kind: 'command', title, cwd: project.path, exited: false, pending: false, continueConversation: false, commandId }
      ])
      setCurrent(key)
    },
    [project.path]
  )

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

  // Informa o App para salvar a sessão (sessões encerradas não voltam).
  const sessionsCb = useRef(onSessionsChange)
  sessionsCb.current = onSessionsChange
  useEffect(() => {
    // Abas de comando (compose) não são restauradas.
    const alive = sessions.filter((s) => !s.exited && s.kind !== 'command')
    const idx = alive.findIndex((s) => s.key === current)
    sessionsCb.current(
      alive.map((s) => ({ kind: s.kind as SavedTerminal['kind'] })),
      Math.max(0, idx)
    )
  }, [sessions, current])

  // Ctrl+Shift+N: nova sessão do Claude (demais atalhos na Etapa 9).
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || !e.shiftKey || e.altKey) return
      if (e.key.toLowerCase() === 'n') {
        e.preventDefault()
        e.stopPropagation()
        addSession('claude')
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active, addSession])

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

  const currentSession = sessions.find((s) => s.key === current)

  return (
    <>
      <aside className="sidebar">
        <button className="side-btn active" aria-label="Terminal" title="Terminal">
          <TerminalIcon />
        </button>
        <button className="side-btn" aria-label="Vault" title="Vault · em breve" disabled>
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
        <button className="side-btn" aria-label="Browser" title="Browser · em breve" disabled>
          <GlobeIcon />
        </button>
        <button className="side-btn" aria-label="Revisão do git" title="Revisão do git · em breve" disabled>
          <GitIcon />
        </button>
      </aside>

      <div className={`workspace ${dragging ? `dragging-${dragging}` : ''}`} ref={workspaceRef}>
        <section className="panel terminal-panel">
          <div className="panel-header">
            <span className="label">Terminal</span>
            <div className="session-tabs" role="tablist">
              {sessions.map((s) => (
                <button
                  key={s.key}
                  role="tab"
                  aria-selected={s.key === current}
                  className={`session-tab ${s.key === current ? 'active' : ''} ${s.exited ? 'exited' : ''}`}
                  onClick={() => setCurrent(s.key)}
                  onAuxClick={(e) => e.button === 1 && closeSession(s.key)}
                >
                  {s.title}
                  {s.exited && <span className="badge">ENCERRADO</span>}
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
            <button className="new-session" onClick={() => addSession('claude')} title="Nova sessão do Claude (Ctrl+Shift+N)">
              + claude
            </button>
            <button className="new-session" onClick={() => addSession('shell')} title="Novo PowerShell">
              + pwsh
            </button>
            <span className="cwd" title={currentSession?.cwd ?? project.path}>
              {'‎'}
              {currentSession?.cwd ?? project.path}
            </span>
            <button
              className={`icon-btn ${layout.rightHidden ? '' : 'on'}`}
              aria-label={layout.rightHidden ? 'Mostrar painéis laterais' : 'Esconder painéis laterais'}
              aria-pressed={!layout.rightHidden}
              title={layout.rightHidden ? 'Mostrar Vault e Docker' : 'Esconder Vault e Docker'}
              onClick={() => setLayout({ rightHidden: !layout.rightHidden })}
            >
              <SidePanelIcon />
            </button>
          </div>

          <div className="terminal-stack">
            {sessions.map((s) =>
              s.pending ? (
                <div key={s.key} className="terminal-resume" hidden={!(active && s.key === current)}>
                  <span className="label" style={{ color: 'var(--accent)' }}>
                    Sessão do Claude restaurada
                  </span>
                  <p>Retomar a última conversa deste projeto ou começar uma nova?</p>
                  <div className="row">
                    <button
                      className="btn btn-primary"
                      onClick={() => update(s.key, { pending: false, continueConversation: true })}
                    >
                      continuar conversa
                    </button>
                    <button className="btn" onClick={() => update(s.key, { pending: false, continueConversation: false })}>
                      nova conversa
                    </button>
                  </div>
                  <span className="hint">
                    continuar executa <code>claude --continue</code> na pasta do projeto
                  </span>
                </div>
              ) : (
                <TerminalPane
                  key={s.key}
                  projectId={project.id}
                  kind={s.kind}
                  continueConversation={s.continueConversation}
                  commandId={s.commandId}
                  accent={accent}
                  visible={active && s.key === current}
                  onCreated={(info) => update(s.key, { title: info.title, cwd: info.cwd })}
                  onExit={() => update(s.key, { exited: true })}
                  onError={() => update(s.key, { exited: true })}
                />
              )
            )}
            {sessions.length === 0 && (
              <div className="terminal-empty">
                <span>Nenhuma sessão aberta.</span>
                <div className="row">
                  <button className="btn" onClick={() => addSession('claude')}>
                    nova sessão do Claude
                  </button>
                  <button className="btn" onClick={() => addSession('shell')}>
                    novo PowerShell
                  </button>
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
              <section className={`panel side-panel ${layout.vaultCollapsed ? 'collapsed' : ''}`} style={vaultStyle}>
                <div className="panel-header">
                  <span className="label">Vault</span>
                  <span className="panel-sub">Obsidian</span>
                  <button
                    className="icon-btn collapse-btn"
                    aria-label={layout.vaultCollapsed ? 'Expandir Vault' : 'Recolher Vault'}
                    aria-expanded={!layout.vaultCollapsed}
                    onClick={() => setLayout({ vaultCollapsed: !layout.vaultCollapsed })}
                  >
                    <ChevronIcon up={layout.vaultCollapsed} />
                  </button>
                </div>
                {!layout.vaultCollapsed && (
                  <div className="panel-placeholder">
                    <VaultIcon size={22} />
                    <span>Notas do vault chegam na Etapa 5.</span>
                  </div>
                )}
              </section>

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

              <DockerPanel
                project={project}
                docker={docker}
                visible={active && !layout.dockerCollapsed}
                collapsed={layout.dockerCollapsed}
                style={dockerStyle}
                onToggleCollapse={() => setLayout({ dockerCollapsed: !layout.dockerCollapsed })}
                onCommand={addCommand}
              />
              {layout.vaultCollapsed && layout.dockerCollapsed && <div style={{ flex: 1 }} />}
            </div>
          </>
        )}
      </div>
    </>
  )
}
