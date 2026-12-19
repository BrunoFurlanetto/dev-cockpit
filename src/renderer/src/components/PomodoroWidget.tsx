import { useEffect, useRef, useState } from 'react'
import type { TodoItem } from '@shared/ipc'
import { formatClock, remaining, type PomodoroConfig, type PomodoroState } from '@shared/pomodoro'
import { PauseIcon, PlayIcon } from './Icons'

interface Props {
  state: PomodoroState
  config: PomodoroConfig
  /** Projeto da aba ativa: as tarefas dele aparecem no menu. */
  project: { id: string; name: string } | null
  /** Atalho já formatado. */
  combo: string
}

/** Pomodoro na barra superior: relógio sempre à vista e um menu com as ações. */
export function PomodoroWidget({ state, config, project, combo }: Props): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [, repaint] = useState(0)
  const [todos, setTodos] = useState<TodoItem[]>([])
  const [todoId, setTodoId] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const pid = project?.id ?? null
  const running = state.endsAt !== null
  const focus = state.phase === 'focus'
  const onBreak = state.phase === 'short' || state.phase === 'long'

  useEffect(() => {
    if (!running) return
    const t = setInterval(() => repaint((n) => n + 1), 250)
    return () => clearInterval(t)
  }, [running])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  // Tarefas do projeto, relidas a cada abertura; a última usada já vem escolhida.
  useEffect(() => {
    if (!open) return
    if (!pid) {
      setTodos([])
      setTodoId('')
      return
    }
    let alive = true
    void window.cockpit.todos.get(pid).then((l) => {
      if (!alive) return
      const pending = l.filter((t) => !t.done)
      setTodos(pending)
      setTodoId(pending.some((t) => t.id === state.todoId) ? state.todoId! : '')
    })
    return () => {
      alive = false
    }
  }, [open, pid, state.todoId])

  const act = (fn: () => void) => () => {
    fn()
    setOpen(false)
  }
  const clock = formatClock(remaining(state, Date.now()))
  const label = state.phase === 'idle' ? 'foco' : onBreak ? `pausa ${clock}` : clock
  const step = focus ? Math.min(state.done + 1, config.cycles) : state.done
  const title = focus ? (running ? 'Foco em andamento' : 'Foco pausado') : state.phase === 'long' ? 'Pausa longa' : onBreak ? 'Pausa curta' : 'Pomodoro'

  return (
    <div className="pomo" ref={rootRef}>
      <button
        className={`pomo-btn ${focus ? 'focus' : onBreak ? 'break' : ''} ${state.phase !== 'idle' && !running ? 'paused' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Pomodoro: ${title}${state.phase === 'idle' ? '' : `, faltam ${clock}`}`}
        title={`${title}${state.text ? ` · ${state.text}` : ''} (${combo})`}
      >
        {state.phase !== 'idle' && !running ? <PauseIcon /> : <PlayIcon />}
        {label}
        {focus && (
          <span className="pomo-step">
            {step}/{config.cycles}
          </span>
        )}
      </button>
      {open && (
        <div className="pomo-pop" role="dialog" aria-label="Pomodoro">
          <div className="pomo-head">
            <span className="label">{title}</span>
            <span className="pomo-dots" title={`${state.done} de ${config.cycles} focos até a pausa longa`}>
              {Array.from({ length: config.cycles }, (_, i) => (
                <span key={i} className={i < state.done ? 'on' : ''} />
              ))}
            </span>
          </div>
          {state.phase !== 'idle' && <span className="pomo-clock">{clock}</span>}
          {focus ? (
            <>
              <span className="pomo-task">{state.text ?? (state.projectId ? `Foco em ${state.projectId}` : 'Foco sem tarefa')}</span>
              <div className="pomo-actions">
                {running ? (
                  <button className="btn" onClick={act(() => window.cockpit.pomodoro.pause())}>
                    pausar
                  </button>
                ) : (
                  <button className="btn btn-primary" onClick={act(() => window.cockpit.pomodoro.resume())}>
                    continuar
                  </button>
                )}
                <button className="btn" onClick={act(() => window.cockpit.pomodoro.stop())} title="Encerra sem contar este foco">
                  encerrar
                </button>
              </div>
            </>
          ) : (
            <>
              {project ? (
                <label className="field">
                  <span className="label">Tarefa de {project.name}</span>
                  <select className="input" value={todoId} onChange={(e) => setTodoId(e.target.value)}>
                    <option value="">sem tarefa</option>
                    {todos.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.text}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className="field-hint">Abra um projeto para ligar o foco a uma tarefa.</span>
              )}
              <div className="pomo-actions">
                <button className="btn btn-primary" onClick={act(() => window.cockpit.pomodoro.start(pid, todoId || null))}>
                  começar foco de {config.focusMin} min
                </button>
                {onBreak && (
                  <button className="btn" onClick={act(() => window.cockpit.pomodoro.stop())}>
                    pular pausa
                  </button>
                )}
              </div>
            </>
          )}
          {config.holdNotifications && <span className="field-hint">No foco, "Claude terminou" espera a pausa. Pedidos de aprovação passam.</span>}
        </div>
      )}
    </div>
  )
}
