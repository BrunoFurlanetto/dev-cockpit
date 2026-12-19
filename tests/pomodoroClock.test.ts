import { IDLE_POMODORO } from '@shared/pomodoro'

const sessions = vi.hoisted(() => ({ list: [] as { sessionId: string; state: string }[] }))
const log = vi.hoisted(() => [] as unknown[])
vi.mock('../src/main/claudeHooks', () => ({ getSessionStates: () => sessions.list }))
vi.mock('../src/main/config', () => ({
  getConfig: () => ({ pomodoro: { focusMin: 25, shortMin: 5, longMin: 15, cycles: 4, holdNotifications: true } })
}))
vi.mock('../src/main/state', () => ({
  getPomodoro: () => IDLE_POMODORO,
  savePomodoro: () => {},
  getPomodoroLog: () => log,
  logPomodoro: (e: unknown) => log.push(e),
  getTodos: () => [{ id: 't1', text: 'corrigir login', done: false, createdAt: 0, doneAt: null }]
}))

import { focusPause, focusStart, holdNotice, startPomodoro, stopPomodoroClock } from '../src/main/pomodoro'

const shown: string[][] = []
const notice = (id: string) => ({ title: `Claude · ${id}`, body: 'Terminou de responder.', tag: `${id}::s-${id}`, project: id })

beforeEach(() => {
  vi.useFakeTimers()
  shown.length = 0
  log.length = 0
  startPomodoro({ changed: () => {}, notify: (...a) => void shown.push(a) })
})
afterEach(() => {
  stopPomodoroClock()
  vi.useRealTimers()
})

test('fora do foco nada é guardado', () => {
  expect(holdNotice(notice('alfa'), 'done')).toBe(false)
})

test('no foco guarda "terminou", deixa passar aprovação e entrega uma só no fim', () => {
  sessions.list = [
    { sessionId: 's-alfa', state: 'waiting' },
    { sessionId: 's-beta', state: 'working' } // já respondida: não volta
  ]
  focusStart('alfa', 't1')
  expect(holdNotice(notice('alfa'), 'done')).toBe(true)
  expect(holdNotice(notice('beta'), 'done')).toBe(true)
  expect(holdNotice(notice('gama'), 'approval')).toBe(false)
  vi.advanceTimersByTime(24 * 60_000)
  expect(shown).toEqual([])
  vi.advanceTimersByTime(61_000)
  expect(shown).toHaveLength(1)
  expect(shown[0][0]).toBe('Foco concluído · corrigir login')
  expect(shown[0][1]).toContain('alfa')
  expect(shown[0][1]).not.toContain('beta')
  expect(log).toHaveLength(1)
})

test('pausar o foco entrega o que estava guardado', () => {
  sessions.list = [{ sessionId: 's-alfa', state: 'waiting' }]
  focusStart(null, null)
  holdNotice(notice('alfa'), 'done')
  focusPause()
  expect(shown).toHaveLength(1)
  expect(log).toHaveLength(0)
})
