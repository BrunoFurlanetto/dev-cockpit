import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectInfo, SessionKind } from '@shared/ipc'
import { CloseIcon, DockerIcon, GitIcon, GlobeIcon, TerminalIcon, VaultIcon } from './Icons'
import { TerminalPane } from './TerminalPane'

interface Session {
  key: number
  kind: SessionKind
  title: string
  cwd: string
  exited: boolean
}

interface Props {
  project: ProjectInfo
  active: boolean
  accent: string
}

export function ProjectView({ project, active, accent }: Props): React.JSX.Element {
  const nextKey = useRef(1)
  const [sessions, setSessions] = useState<Session[]>([])
  const [current, setCurrent] = useState<number | null>(null)

  const addSession = useCallback(
    (kind: SessionKind) => {
      const key = nextKey.current++
      const title = kind === 'claude' ? `claude · ${project.name}` : 'pwsh'
      setSessions((s) => [...s, { key, kind, title, cwd: project.path, exited: false }])
      setCurrent(key)
    },
    [project.name, project.path]
  )

  // Ao abrir o projeto, já inicia uma sessão do Claude.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    addSession('claude')
  }, [addSession])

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

  // Ctrl+Shift+N: nova sessão do Claude (demais atalhos na Etapa 9).
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || !e.shiftKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'n') {
        e.preventDefault()
        e.stopPropagation()
        addSession('claude')
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active, addSession])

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
        <button className="side-btn" aria-label="Docker" title="Docker · em breve" disabled>
          <DockerIcon />
        </button>
        <button className="side-btn" aria-label="Browser" title="Browser · em breve" disabled>
          <GlobeIcon />
        </button>
        <button className="side-btn" aria-label="Revisão do git" title="Revisão do git · em breve" disabled>
          <GitIcon />
        </button>
      </aside>

      <div className="workspace">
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
          </div>

          <div className="terminal-stack">
            {sessions.map((s) => (
              <TerminalPane
                key={s.key}
                projectId={project.id}
                kind={s.kind}
                accent={accent}
                visible={active && s.key === current}
                onCreated={(info) => update(s.key, { title: info.title, cwd: info.cwd })}
                onExit={() => update(s.key, { exited: true })}
                onError={() => update(s.key, { exited: true })}
              />
            ))}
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
      </div>
    </>
  )
}
