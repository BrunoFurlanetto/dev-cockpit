import {
  countByTodo,
  DEFAULT_POMODORO as CFG,
  formatClock,
  IDLE_POMODORO,
  isFocusing,
  LATE_LIMIT_MS,
  pause,
  remaining,
  resume,
  sanitizePomodoroConfig,
  sanitizePomodoroState,
  startFocus,
  stop,
  tick,
  type PomodoroState
} from '@shared/pomodoro'

const T0 = new Date(2026, 11, 19, 10, 0).getTime()
const MIN = 60_000
const target = { projectId: 'sgo', todoId: 't1', text: 'corrigir login' }
const finish = (s: PomodoroState): ReturnType<typeof tick> => tick(s, CFG, s.endsAt!)

test('foco concluído registra o pomodoro e começa a pausa curta', () => {
  const s = startFocus(IDLE_POMODORO, CFG, target, T0)
  expect(tick(s, CFG, T0 + 24 * MIN).event).toBeNull()
  const r = tick(s, CFG, T0 + 25 * MIN)
  expect(r.event).toBe('focus-done')
  expect(r.entry).toEqual({ start: T0, end: T0 + 25 * MIN, minutes: 25, ...target })
  expect(r.state).toMatchObject({ phase: 'short', done: 1, endsAt: T0 + 30 * MIN })
})

test('quarto foco leva à pausa longa e o ciclo zera depois', () => {
  let s: PomodoroState = IDLE_POMODORO
  let now = T0
  for (let i = 1; i <= 4; i++) {
    const r = finish(startFocus(s, CFG, target, now))
    expect(r.state.phase).toBe(i === 4 ? 'long' : 'short')
    const b = finish(r.state)
    expect(b.event).toBe('break-done')
    expect(b.entry).toBeNull()
    now = r.state.endsAt!
    s = b.state
  }
  expect(s).toMatchObject({ phase: 'idle', done: 0 })
})

test('pular a pausa longa também recomeça o ciclo', () => {
  const s = { ...finish({ ...startFocus(IDLE_POMODORO, CFG, target, T0), done: 3 }).state }
  expect(s.phase).toBe('long')
  expect(startFocus(s, CFG, target, s.startedAt).done).toBe(0)
})

test('PC dormindo: foco vencido há mais de 2 min não conta', () => {
  const s = startFocus(IDLE_POMODORO, CFG, target, T0)
  expect(tick(s, CFG, s.endsAt! + LATE_LIMIT_MS).event).toBe('focus-done')
  const r = tick(s, CFG, s.endsAt! + LATE_LIMIT_MS + 1)
  expect(r).toMatchObject({ event: 'missed', entry: null, state: { phase: 'idle', done: 0 } })
})

test('pausar guarda o que falta e continuar retoma', () => {
  const p = pause(startFocus(IDLE_POMODORO, CFG, target, T0), T0 + 10 * MIN)
  expect(p.endsAt).toBeNull()
  expect(isFocusing(p)).toBe(false)
  expect(remaining(p, T0 + 999 * MIN)).toBe(15 * MIN)
  expect(tick(p, CFG, T0 + 999 * MIN).event).toBeNull()
  expect(resume(p, T0 + 60 * MIN).endsAt).toBe(T0 + 75 * MIN)
})

test('encerrar não conta o foco e mantém o ciclo', () => {
  const s = stop({ ...startFocus(IDLE_POMODORO, CFG, target, T0), done: 2 }, CFG)
  expect(s).toMatchObject({ phase: 'idle', done: 2, endsAt: null })
})

test('ciclo não atravessa o dia', () => {
  const s = stop(finish(startFocus(IDLE_POMODORO, CFG, target, T0)).state, CFG)
  expect(startFocus(s, CFG, target, T0 + 60 * MIN).done).toBe(1)
  expect(startFocus(s, CFG, target, T0 + 24 * 60 * MIN).done).toBe(0)
})

test('configuração e estado inválidos caem no padrão', () => {
  expect(sanitizePomodoroConfig({ focusMin: 'x', shortMin: 0, longMin: 999, cycles: null })).toEqual({
    focusMin: 25,
    shortMin: 1,
    longMin: 120,
    cycles: 4,
    holdNotifications: true
  })
  expect(sanitizePomodoroState(null)).toEqual(IDLE_POMODORO)
  expect(sanitizePomodoroState({ phase: 'x', endsAt: 5 })).toMatchObject({ phase: 'idle', endsAt: null })
})

test('contagem por tarefa e relógio', () => {
  const e = { start: 0, end: 1, minutes: 25, projectId: null, text: null }
  expect(countByTodo([{ ...e, todoId: 'a' }, { ...e, todoId: 'a' }, { ...e, todoId: null }])).toEqual({ a: 2 })
  expect(formatClock(25 * MIN)).toBe('25:00')
  expect(formatClock(59_001)).toBe('01:00')
  expect(formatClock(90 * MIN)).toBe('90:00')
})
