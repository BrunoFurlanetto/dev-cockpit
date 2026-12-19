import { useEffect, useState } from 'react'
import { IDLE_POMODORO, isFocusing, type PomodoroState } from '@shared/pomodoro'

/** Estado do pomodoro, mantido pelo main. */
export function usePomodoro(): PomodoroState {
  const [state, setState] = useState<PomodoroState>(IDLE_POMODORO)
  useEffect(() => {
    void window.cockpit.pomodoro.get().then(setState)
    return window.cockpit.pomodoro.onChanged(setState)
  }, [])
  return state
}

/** Pomodoros concluídos por tarefa; reconfere a cada mudança de fase. */
export function usePomodoroCounts(state: PomodoroState): Record<string, number> {
  const [counts, setCounts] = useState<Record<string, number>>({})
  useEffect(() => {
    void window.cockpit.pomodoro.counts().then(setCounts)
  }, [state.phase, state.done])
  return counts
}

/**
 * Ação única do atalho: pausa ou retoma o foco; parado ou em pausa, começa o
 * próximo. Mantém a última tarefa se ela for do projeto atual (ou sem projeto aberto).
 */
export function toggleFocus(s: PomodoroState, activeProjectId: string | null): void {
  if (isFocusing(s)) window.cockpit.pomodoro.pause()
  else if (s.phase === 'focus') window.cockpit.pomodoro.resume()
  else if (s.todoId && (!activeProjectId || s.projectId === activeProjectId)) window.cockpit.pomodoro.start(s.projectId, s.todoId)
  else window.cockpit.pomodoro.start(activeProjectId, null)
}
