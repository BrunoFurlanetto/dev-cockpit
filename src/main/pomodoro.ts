import { FocusGate, heldProjects, mergeHeld, type HeldNotice } from '@shared/focusGate'
import * as P from '@shared/pomodoro'
import { getSessionStates } from './claudeHooks'
import { getConfig } from './config'
import { getPomodoro, getPomodoroLog, getTodos, logPomodoro, savePomodoro } from './state'

/**
 * Relógio do pomodoro no main: o prazo é absoluto, então segue valendo com a
 * janela minimizada e depois de reabrir o app. Também segura as notificações
 * do Claude durante o foco.
 */

/** Duração de um "minuto" (testes manuais encurtam com COCKPIT_POMODORO_MIN_MS). */
const UNIT_MS = Number(process.env['COCKPIT_POMODORO_MIN_MS']) || 60_000
const TICK_MS = 500

interface Hooks {
  changed: (s: P.PomodoroState) => void
  notify: (title: string, body: string, tag: string) => void
}

let state: P.PomodoroState = P.IDLE_POMODORO
let hooks: Hooks | null = null
let timer: NodeJS.Timeout | null = null
const gate = new FocusGate()

const cfg = (): P.PomodoroConfig => getConfig().pomodoro

function set(next: P.PomodoroState): void {
  if (next === state) return
  state = next
  savePomodoro(next)
  hooks?.changed(next)
}

function releaseHeld(): HeldNotice[] {
  const waiting = new Set(
    getSessionStates()
      .filter((s) => s.state === 'waiting' || s.state === 'approval')
      .map((s) => s.sessionId)
  )
  return gate.release((tag) => waiting.has(tag.split('::')[1] ?? ''))
}

/** Foco interrompido (pausa ou encerramento): o que estava guardado sai agora. */
function flushHeld(): void {
  const m = mergeHeld(releaseHeld())
  if (m) hooks?.notify(m.title, m.body, m.tag)
}

function onTick(): void {
  if (!P.isRunning(state)) return
  const c = cfg()
  const r = P.tick(state, c, Date.now(), UNIT_MS)
  if (r.state === state) return
  if (r.entry) logPomodoro(r.entry)
  set(r.state)
  if (r.event === 'focus-done') {
    const held = releaseHeld()
    const rest = r.state.phase === 'long' ? `Pausa longa de ${c.longMin} min.` : `Pausa de ${c.shortMin} min.`
    const waiting = held.length ? ` Claude esperando você: ${heldProjects(held)}.` : ''
    hooks?.notify(r.entry?.text ? `Foco concluído · ${r.entry.text}` : 'Foco concluído', rest + waiting, held[held.length - 1]?.tag ?? '')
  } else if (r.event === 'break-done') {
    hooks?.notify('Pausa encerrada', 'Pronto para o próximo foco?', '')
  } else if (r.event === 'missed') {
    flushHeld()
  }
}

export function startPomodoro(h: Hooks): void {
  hooks = h
  state = getPomodoro()
  timer ??= setInterval(onTick, TICK_MS)
}

export function stopPomodoroClock(): void {
  if (timer) clearInterval(timer)
  timer = null
}

export const pomodoroState = (): P.PomodoroState => state

export function focusStart(projectId: string | null, todoId: string | null): void {
  const todo = projectId && todoId ? getTodos(projectId).find((t) => t.id === todoId && !t.done) : undefined
  set(P.startFocus(state, cfg(), { projectId, todoId: todo?.id ?? null, text: todo?.text ?? null }, Date.now(), UNIT_MS))
}

export function focusPause(): void {
  set(P.pause(state, Date.now()))
  flushHeld()
}

export function focusResume(): void {
  set(P.resume(state, Date.now()))
}

export function focusStop(): void {
  set(P.stop(state, cfg()))
  flushHeld()
}

export const pomodoroCounts = (): Record<string, number> => P.countByTodo(getPomodoroLog())

/** true = guardada até o fim do foco; aprovação nunca é guardada. */
export function holdNotice(n: HeldNotice, kind: 'done' | 'approval'): boolean {
  if (kind === 'approval' || !P.isFocusing(state) || !cfg().holdNotifications) return false
  gate.hold(n)
  return true
}
