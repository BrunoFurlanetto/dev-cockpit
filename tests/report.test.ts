import { addDays, dayKey, daysBetween, parseDay, weekStart } from '@shared/dates'
import { buildReport, hourTicks, reportCsv } from '@shared/report'

const pom = (day: number, projectId: string | null) => ({
  start: 0,
  end: new Date(2026, 11, day, 12).getTime(),
  minutes: 25,
  projectId,
  todoId: null,
  text: null
})

const time = { '2026-12-14': { sgo: 3600, crivo: 1800 }, '2026-12-16': { sgo: 5400 }, '2026-12-21': { sgo: 999 } }
const report = buildReport('2026-12-14', '2026-12-20', time, [pom(14, 'sgo'), pom(15, null), pom(21, 'sgo')])

test('agrega por dia e projeto, só no período', () => {
  expect(report.days).toHaveLength(7)
  expect(report.seconds).toBe(10800)
  expect(report.pomodoros).toBe(2)
  expect(report.projects).toEqual([
    { id: 'sgo', seconds: 9000, pomodoros: 1, days: 2 },
    { id: 'crivo', seconds: 1800, pomodoros: 0, days: 1 },
    { id: '', seconds: 0, pomodoros: 1, days: 1 }
  ])
})

test('CSV abre no Excel pt-BR e não vira fórmula', () => {
  const csv = reportCsv(buildReport('2026-12-14', '2026-12-14', { '2026-12-14': { '=1+1': 5400, 'a;"b': 60 } }, []))
  expect(csv.startsWith('\uFEFFdata;projeto;horas;segundos;pomodoros\r\n')).toBe(true)
  expect(csv).toContain("14/12/2026;'=1+1;1,50;5400;0")
  expect(csv).toContain('"a;""b"')
})

test('escala do eixo', () => {
  expect(hourTicks(0)).toEqual([0, 0.25])
  expect(hourTicks(3 * 3600)).toEqual([0, 1, 2, 3])
  expect(Math.max(...hourTicks(7.2 * 3600))).toBe(8)
  expect(Math.max(...hourTicks(24 * 3600))).toBe(24)
})

test('datas', () => {
  expect(parseDay('2026-02-30')).toBeNull()
  expect(dayKey(weekStart(new Date(2026, 11, 20)))).toBe('2026-12-14')
  expect(dayKey(addDays(new Date(2026, 11, 31), 1))).toBe('2027-01-01')
  expect(daysBetween('2026-12-20', '2026-12-14')).toEqual([])
})
