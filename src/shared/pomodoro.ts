import { dayKey } from './dates'

/** Regras do pomodoro, sem relógio nem Electron: quem chama passa o `now`. */

export interface PomodoroConfig {
  focusMin: number
  shortMin: number
  longMin: number
  /** Focos até a pausa longa. */
  cycles: number
  /** Segura "Claude terminou" durante o foco (aprovação passa sempre). */
  holdNotifications: boolean
}

export const DEFAULT_POMODORO: PomodoroConfig = { focusMin: 25, shortMin: 5, longMin: 15, cycles: 4, holdNotifications: true }

export type PomodoroPhase = 'idle' | 'focus' | 'short' | 'long'

export interface PomodoroTarget {
  projectId: string | null
  todoId: string | null
  /** Texto da tarefa no momento do início. */
  text: string | null
}

export interface PomodoroState extends PomodoroTarget {
  phase: PomodoroPhase
  /** Fim da fase (ms); null = pausado ou parado. */
  endsAt: number | null
  /** Quanto falta, quando pausado. */
  remainingMs: number
  /** Início da fase de foco (ms). */
  startedAt: number
  /** Focos concluídos no ciclo atual. */
  done: number
  /** Dia do último foco concluído: o ciclo recomeça no dia seguinte. */
  doneDay: string | null
}

/** Foco concluído, gravado no histórico. */
export interface PomodoroEntry extends PomodoroTarget {
  start: number
  end: number
  minutes: number
}

export const IDLE_POMODORO: PomodoroState = {
  phase: 'idle',
  endsAt: null,
  remainingMs: 0,
  startedAt: 0,
  done: 0,
  doneDay: null,
  projectId: null,
  todoId: null,
  text: null
}

/** Atraso máximo para o foco ainda contar; acima disso o PC dormiu ou o app estava fechado. */
export const LATE_LIMIT_MS = 2 * 60_000

const int = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Math.round(Number(v))
  return v !== null && v !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export function sanitizePomodoroConfig(input: unknown): PomodoroConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<PomodoroConfig>
  return {
    focusMin: int(raw.focusMin, 1, 180, DEFAULT_POMODORO.focusMin),
    shortMin: int(raw.shortMin, 1, 60, DEFAULT_POMODORO.shortMin),
    longMin: int(raw.longMin, 1, 120, DEFAULT_POMODORO.longMin),
    cycles: int(raw.cycles, 1, 12, DEFAULT_POMODORO.cycles),
    holdNotifications: raw.holdNotifications === undefined ? true : Boolean(raw.holdNotifications)
  }
}

export const isRunning = (s: PomodoroState): boolean => s.phase !== 'idle' && s.endsAt !== null

/** Foco contando agora (pausado não segura notificações). */
export const isFocusing = (s: PomodoroState): boolean => s.phase === 'focus' && s.endsAt !== null

export const remaining = (s: PomodoroState, now: number): number =>
  s.phase === 'idle' ? 0 : Math.max(0, s.endsAt !== null ? s.endsAt - now : s.remainingMs)

/** Começa um foco; substitui a fase atual (um foco em andamento é descartado). */
export function startFocus(s: PomodoroState, cfg: PomodoroConfig, target: PomodoroTarget, now: number, unitMs = 60_000): PomodoroState {
  const sameDay = s.doneDay === dayKey(new Date(now))
  return {
    ...target,
    phase: 'focus',
    startedAt: now,
    endsAt: now + cfg.focusMin * unitMs,
    remainingMs: 0,
    // Também zera quando a pausa longa foi pulada.
    done: sameDay && s.done < cfg.cycles ? s.done : 0,
    doneDay: sameDay ? s.doneDay : null
  }
}

export function pause(s: PomodoroState, now: number): PomodoroState {
  return isRunning(s) ? { ...s, remainingMs: remaining(s, now), endsAt: null } : s
}

export function resume(s: PomodoroState, now: number): PomodoroState {
  return s.phase !== 'idle' && s.endsAt === null ? { ...s, endsAt: now + s.remainingMs, remainingMs: 0 } : s
}

/** Encerra a fase sem contar o foco. A tarefa fica sugerida para o próximo. */
export function stop(s: PomodoroState, cfg: PomodoroConfig): PomodoroState {
  return { ...s, phase: 'idle', endsAt: null, remainingMs: 0, startedAt: 0, done: s.phase === 'long' || s.done >= cfg.cycles ? 0 : s.done }
}

export interface TickResult {
  state: PomodoroState
  /** Foco concluído nesta passagem. */
  entry: PomodoroEntry | null
  /** O que acabou; 'missed' = foco vencido com o PC dormindo ou o app fechado. */
  event: 'focus-done' | 'break-done' | 'missed' | null
}

export function tick(s: PomodoroState, cfg: PomodoroConfig, now: number, unitMs = 60_000): TickResult {
  if (!isRunning(s) || now < s.endsAt!) return { state: s, entry: null, event: null }
  const late = now - s.endsAt! > LATE_LIMIT_MS
  if (s.phase !== 'focus') return { state: stop(s, cfg), entry: null, event: late ? null : 'break-done' }
  if (late) return { state: stop(s, cfg), entry: null, event: 'missed' }
  const done = s.done + 1
  const long = done >= cfg.cycles
  const entry: PomodoroEntry = {
    start: s.startedAt,
    end: s.endsAt!,
    minutes: cfg.focusMin,
    projectId: s.projectId,
    todoId: s.todoId,
    text: s.text
  }
  return {
    state: {
      ...s,
      phase: long ? 'long' : 'short',
      startedAt: now,
      endsAt: now + (long ? cfg.longMin : cfg.shortMin) * unitMs,
      remainingMs: 0,
      done,
      doneDay: dayKey(new Date(s.endsAt!))
    },
    entry,
    event: 'focus-done'
  }
}

/** Estado lido do disco: campos inválidos viram parado. */
export function sanitizePomodoroState(input: unknown): PomodoroState {
  const r = input as Partial<PomodoroState> | null
  if (!r || typeof r !== 'object') return IDLE_POMODORO
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
  const phase = r.phase === 'focus' || r.phase === 'short' || r.phase === 'long' ? r.phase : 'idle'
  const endsAt = phase !== 'idle' && num(r.endsAt) > 0 ? num(r.endsAt) : null
  return {
    phase,
    endsAt,
    remainingMs: num(r.remainingMs),
    startedAt: num(r.startedAt),
    done: Math.min(12, Math.round(num(r.done))),
    doneDay: str(r.doneDay),
    projectId: str(r.projectId),
    todoId: str(r.todoId),
    text: str(r.text)
  }
}

/** Pomodoros concluídos por tarefa. */
export function countByTodo(entries: PomodoroEntry[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const e of entries) if (e.todoId) out[e.todoId] = (out[e.todoId] ?? 0) + 1
  return out
}

/** 24:59; passa de uma hora em minutos (90:00). Arredonda para cima: começa em 25:00. */
export function formatClock(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}
