import { dayKey, daysBetween, parseDay } from './dates'
import type { PomodoroEntry } from './pomodoro'

/** Relatório de tempo: agrega os segundos por dia/projeto e gera o CSV. */

export type TimeByDay = Record<string, Record<string, number>>

export interface ReportDay {
  day: string
  seconds: number
  pomodoros: number
  projects: { id: string; seconds: number; pomodoros: number }[]
}

export interface Report {
  days: ReportDay[]
  projects: { id: string; seconds: number; pomodoros: number; days: number }[]
  seconds: number
  pomodoros: number
}

/** Pomodoro sem projeto entra com este id. */
export const NO_PROJECT = ''

export function buildReport(from: string, to: string, time: TimeByDay, pomodoros: PomodoroEntry[]): Report {
  const days: ReportDay[] = daysBetween(from, to).map((day) => {
    const map = new Map<string, { id: string; seconds: number; pomodoros: number }>()
    const row = (id: string): { id: string; seconds: number; pomodoros: number } => {
      let r = map.get(id)
      if (!r) map.set(id, (r = { id, seconds: 0, pomodoros: 0 }))
      return r
    }
    for (const [id, s] of Object.entries(time[day] ?? {})) if (s > 0) row(id).seconds += s
    for (const p of pomodoros) if (dayKey(new Date(p.end)) === day) row(p.projectId ?? NO_PROJECT).pomodoros++
    const projects = [...map.values()].sort((a, b) => b.seconds - a.seconds || b.pomodoros - a.pomodoros)
    return {
      day,
      projects,
      seconds: projects.reduce((n, p) => n + p.seconds, 0),
      pomodoros: projects.reduce((n, p) => n + p.pomodoros, 0)
    }
  })
  const totals = new Map<string, Report['projects'][number]>()
  for (const d of days)
    for (const p of d.projects) {
      const t = totals.get(p.id) ?? { id: p.id, seconds: 0, pomodoros: 0, days: 0 }
      t.seconds += p.seconds
      t.pomodoros += p.pomodoros
      t.days++
      totals.set(p.id, t)
    }
  return {
    days,
    projects: [...totals.values()].sort((a, b) => b.seconds - a.seconds || b.pomodoros - a.pomodoros),
    seconds: days.reduce((n, d) => n + d.seconds, 0),
    pomodoros: days.reduce((n, d) => n + d.pomodoros, 0)
  }
}

/** Campo de CSV: aspas quando precisa e apóstrofo para texto que o Excel leria como fórmula. */
function cell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** CSV para o Excel em português: BOM, ponto e vírgula e vírgula decimal. */
export function reportCsv(r: Report): string {
  const rows = [['data', 'projeto', 'horas', 'segundos', 'pomodoros']]
  for (const d of r.days) {
    const date = parseDay(d.day)
    const shown = date ? d.day.split('-').reverse().join('/') : d.day
    for (const p of d.projects) {
      rows.push([shown, cell(p.id || 'sem projeto'), (p.seconds / 3600).toFixed(2).replace('.', ','), String(Math.round(p.seconds)), String(p.pomodoros)])
    }
  }
  return '\uFEFF' + rows.map((x) => x.join(';')).join('\r\n') + '\r\n'
}

/** Escala do eixo em horas: passo "redondo" com 2 a 5 divisões. */
export function hourTicks(maxSeconds: number): number[] {
  const hours = maxSeconds / 3600
  const step = [0.25, 0.5, 1, 2, 3, 4, 6].find((s) => hours / s <= 4) ?? 6
  const top = Math.max(1, Math.ceil(hours / step))
  return Array.from({ length: top + 1 }, (_, i) => i * step)
}
