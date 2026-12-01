import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  CommandId,
  ContainerAction,
  ContainerInfo,
  ContainerStats,
  DockerLogLine,
  DockerSummary,
  ProjectInfo
} from '@shared/ipc'
import { ChevronIcon, CloseIcon, DockerIcon } from './Icons'

interface Props {
  project: ProjectInfo
  docker: DockerSummary | null
  /** Aba do projeto ativa e painel expandido. */
  visible: boolean
  collapsed: boolean
  style: React.CSSProperties
  onToggleCollapse: () => void
  /** Abas do painel (Docker / To-do), no lugar do rótulo. */
  tabs?: React.ReactNode
  onCommand: (id: CommandId) => void
}

const STATS_MS = 3_000
const MAX_LOG_LINES = 200

function formatMem(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

function dotColor(state: string): string {
  if (state === 'running') return 'var(--ok)'
  if (state === 'restarting' || state === 'paused' || state === 'created') return 'var(--warn)'
  if (state === 'dead') return 'var(--error)'
  return 'var(--faint)'
}

const PlayIcon = (): React.JSX.Element => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M6 4l14 8-14 8z" />
  </svg>
)
const StopIcon = (): React.JSX.Element => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <rect x="5" y="5" width="14" height="14" rx="1.5" />
  </svg>
)
const RestartIcon = (): React.JSX.Element => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
  </svg>
)
const LogsIcon = (): React.JSX.Element => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M4 6h16M4 12h16M4 18h10" />
  </svg>
)

export function DockerPanel({ project, docker, visible, collapsed, style, onToggleCollapse, onCommand, tabs }: Props): React.JSX.Element {
  const engine = docker?.engine
  const summary = docker?.projects[project.id]
  const hasCompose = project.composeFile !== null || !!summary?.hasCompose
  const [containers, setContainers] = useState<ContainerInfo[]>([])
  const [stats, setStats] = useState<Record<string, ContainerStats>>({})
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [error, setError] = useState<string | null>(null)
  const [logs, setLogs] = useState<DockerLogLine[]>([])
  const [logFilter, setLogFilter] = useState<string | null>(null)
  const [startingDesktop, setStartingDesktop] = useState(false)

  const engineUp = !!engine?.up

  // Lista de containers: recarrega quando o resumo do projeto (ou o engine) muda.
  const summaryKey = `${engineUp}:${summary?.running ?? 0}:${summary?.total ?? 0}`
  const refresh = useCallback(async () => {
    if (!engineUp) {
      setContainers([])
      return
    }
    setContainers(await window.cockpit.docker.containers(project.id))
  }, [engineUp, project.id])

  useEffect(() => {
    void refresh()
  }, [refresh, summaryKey])

  useEffect(() => {
    if (engineUp) setStartingDesktop(false)
  }, [engineUp])

  // CPU/memória: só com o painel visível e containers rodando.
  const runningCount = containers.filter((c) => c.state === 'running').length
  useEffect(() => {
    if (!visible || !engineUp || runningCount === 0) return
    let cancelled = false
    const load = async (): Promise<void> => {
      const list = await window.cockpit.docker.stats(project.id)
      if (!cancelled) setStats(Object.fromEntries(list.map((s) => [s.id, s])))
    }
    void load()
    const t = setInterval(() => void load(), STATS_MS)
    return () => {
      cancelled = true
      clearInterval(t)
    }
  }, [visible, engineUp, runningCount, project.id])

  // Logs ao vivo enquanto visível.
  useEffect(() => {
    if (!visible || !engineUp) return
    const off = window.cockpit.docker.onLogs((pid, lines) => {
      if (pid !== project.id) return
      setLogs((prev) => [...prev, ...lines].slice(-MAX_LOG_LINES))
    })
    setLogs([])
    window.cockpit.docker.subscribeLogs(project.id)
    return () => {
      off()
      window.cockpit.docker.unsubscribeLogs(project.id)
    }
  }, [visible, engineUp, project.id])

  // Auto-rolagem dos logs, a menos que o usuário tenha subido.
  const logRef = useRef<HTMLDivElement>(null)
  const stickBottom = useRef(true)
  useLayoutEffect(() => {
    const el = logRef.current
    if (el && stickBottom.current) el.scrollTop = el.scrollHeight
  }, [logs, logFilter])

  const act = async (c: ContainerInfo, action: ContainerAction): Promise<void> => {
    setBusy((b) => ({ ...b, [c.id]: true }))
    setError(null)
    try {
      await window.cockpit.docker.action(project.id, c.id, action)
      await refresh()
    } catch (e) {
      const msg = e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e)
      setError(`${c.service ?? c.name}: ${msg}`)
    } finally {
      setBusy((b) => ({ ...b, [c.id]: false }))
    }
  }

  const stopped = containers.length - runningCount
  const filterName = logFilter ? (containers.find((c) => c.id === logFilter)?.service ?? containers.find((c) => c.id === logFilter)?.name) : null
  const shownLogs = logFilter ? logs.filter((l) => l.containerId === logFilter) : logs

  let body: React.JSX.Element
  if (!docker) {
    body = <div className="panel-placeholder">conectando ao Docker…</div>
  } else if (!engineUp) {
    body = (
      <div className="panel-placeholder">
        <DockerIcon size={22} />
        <span>Docker Engine não está rodando.</span>
        {engine?.desktopAvailable && (
          <button
            className="btn"
            disabled={startingDesktop}
            onClick={() => {
              setStartingDesktop(true)
              void window.cockpit.docker.startDesktop()
            }}
          >
            {startingDesktop ? 'iniciando Docker Desktop…' : 'iniciar Docker Desktop'}
          </button>
        )}
      </div>
    )
  } else if (containers.length === 0) {
    body = (
      <div className="panel-placeholder">
        <DockerIcon size={22} />
        {hasCompose ? (
          <>
            <span>Nenhum container deste projeto.</span>
            <button className="btn" onClick={() => onCommand('compose:up')}>
              compose up
            </button>
          </>
        ) : (
          <span>Projeto sem docker-compose e sem containers.</span>
        )}
      </div>
    )
  } else {
    body = (
      <div className="docker-body">
        <div className="containers">
          {containers.map((c) => {
            const st = stats[c.id]
            const running = c.state === 'running'
            const cpu = st ? Math.min(100, st.cpu) : 0
            return (
              <div key={c.id} className="container-row" data-container={c.service ?? c.name}>
                <span className="status-dot" style={{ background: dotColor(c.state) }} title={c.status} />
                <div className="container-name">
                  <span className="cname">{c.service ?? c.name}</span>
                  <span className="csub">
                    {c.image}
                    {c.ports.length > 0 ? ` · ${c.ports.join(', ')}` : running ? '' : ` · ${c.status.toLowerCase()}`}
                  </span>
                </div>
                <div className="container-actions">
                  {running ? (
                    <button className="icon-btn" aria-label={`Parar ${c.name}`} title="Parar" disabled={busy[c.id]} onClick={() => void act(c, 'stop')}>
                      <StopIcon />
                    </button>
                  ) : (
                    <button className="icon-btn" aria-label={`Iniciar ${c.name}`} title="Iniciar" disabled={busy[c.id]} onClick={() => void act(c, 'start')}>
                      <PlayIcon />
                    </button>
                  )}
                  <button className="icon-btn" aria-label={`Reiniciar ${c.name}`} title="Reiniciar" disabled={busy[c.id] || !running} onClick={() => void act(c, 'restart')}>
                    <RestartIcon />
                  </button>
                  <button
                    className={`icon-btn ${logFilter === c.id ? 'on' : ''}`}
                    aria-label={`Logs de ${c.name}`}
                    title="Mostrar só os logs deste container"
                    onClick={() => setLogFilter(logFilter === c.id ? null : c.id)}
                  >
                    <LogsIcon />
                  </button>
                </div>
                <div className="container-cpu">
                  {running ? (
                    <>
                      <span>CPU {st ? `${cpu.toFixed(cpu < 10 ? 1 : 0)}%` : '…'}</span>
                      <div className="meter">
                        <div style={{ width: `${Math.max(cpu > 0 ? 2 : 0, cpu)}%` }} />
                      </div>
                    </>
                  ) : (
                    <span className="muted">{busy[c.id] ? '…' : 'parado'}</span>
                  )}
                </div>
                <span className="container-mem">{running && st ? formatMem(st.memUsage) : '—'}</span>
              </div>
            )
          })}
        </div>
        {error && (
          <div className="docker-error" role="alert">
            {error}
          </div>
        )}
        <div className="docker-logs-head">
          <span className="label">Logs</span>
          {filterName && (
            <button className="log-filter" onClick={() => setLogFilter(null)} aria-label="Mostrar logs de todos os containers">
              {filterName} <CloseIcon size={8} />
            </button>
          )}
        </div>
        <div
          className="docker-logs"
          ref={logRef}
          onScroll={(e) => {
            const el = e.currentTarget
            stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
          }}
        >
          {shownLogs.length === 0 ? (
            <div className="log-empty">{runningCount ? 'aguardando logs…' : 'nenhum container rodando'}</div>
          ) : (
            shownLogs.map((l, i) => (
              <div key={i} className={`log-line ${l.stream === 'err' ? 'err' : ''}`}>
                {!logFilter && <span className="log-src">{l.name}</span>}
                {!logFilter && ' | '}
                {l.text}
              </div>
            ))
          )}
        </div>
      </div>
    )
  }

  return (
    <section className={`panel side-panel ${collapsed ? 'collapsed' : ''}`} style={style}>
      <div className="panel-header">
        {tabs ?? <span className="label">Docker</span>}
        {engineUp && containers.length > 0 ? (
          <span className="panel-sub">
            <span style={{ color: runningCount ? 'var(--ok)' : undefined }}>{runningCount} rodando</span>
            {stopped > 0 && ` · ${stopped} ${stopped === 1 ? 'parado' : 'parados'}`}
          </span>
        ) : (
          <span className="panel-sub">{engineUp ? 'containers do projeto' : 'engine parado'}</span>
        )}
        <div style={{ flex: 1 }} />
        {engineUp && hasCompose && !collapsed && (
          <>
            <button className="mini-btn" onClick={() => onCommand('compose:up')} title="docker compose up -d (abre numa aba do terminal)">
              compose up
            </button>
            {containers.length > 0 && (
              <button className="mini-btn" onClick={() => onCommand('compose:down')} title="docker compose down (abre numa aba do terminal)">
                down
              </button>
            )}
          </>
        )}
        <button
          className="icon-btn"
          aria-label={collapsed ? 'Expandir Docker' : 'Recolher Docker'}
          aria-expanded={!collapsed}
          onClick={onToggleCollapse}
        >
          <ChevronIcon up={collapsed} />
        </button>
      </div>
      {!collapsed && body}
    </section>
  )
}
