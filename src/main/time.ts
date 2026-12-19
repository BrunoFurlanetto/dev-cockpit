import type { TimeMap, TimeSummary } from '@shared/ipc'
import { addDays, dayKey, daysBetween, weekStart } from '@shared/dates'
import type { TimeByDay } from '@shared/report'
import { getTimeBuckets, saveTimeBuckets } from './state'

/**
 * Conta tempo do projeto ativo enquanto: há projeto ativo, a janela está em
 * foco e houve input nos últimos IDLE_MS. Acumula em memória e grava a cada
 * FLUSH_MS e ao sair.
 */

const IDLE_MS = Number(process.env['COCKPIT_IDLE_MS']) || 5 * 60_000
const TICK_MS = 1_000
const FLUSH_MS = 30_000
const NOTIFY_MS = 10_000
const KEEP_DAYS = 400

let buckets: Record<string, Record<string, number>> | null = null
let activeProject: string | null = null
let focused = false
let lastInput = 0
let lastTick = 0
let dirty = false
let lastFlush = 0
let lastNotify = 0
let notify: ((s: TimeSummary) => void) | null = null
let timer: NodeJS.Timeout | null = null

function data(): Record<string, Record<string, number>> {
  buckets ??= { ...getTimeBuckets() }
  return buckets
}

function counting(now: number): boolean {
  return activeProject !== null && focused && now - lastInput < IDLE_MS
}

export function summary(): TimeSummary {
  const now = new Date()
  const all = data()
  const today: TimeMap = { ...(all[dayKey(now)] ?? {}) }
  const week: TimeMap = {}
  const monday = weekStart(now)
  for (let i = 0; i < 7; i++) {
    const bucket = all[dayKey(addDays(monday, i))]
    if (bucket) for (const [p, sec] of Object.entries(bucket)) week[p] = (week[p] ?? 0) + sec
  }
  return { today, week }
}

/** Segundos por dia e projeto no período (inclui o que ainda não foi gravado). */
export function timeRange(from: string, to: string): TimeByDay {
  const all = data()
  const out: TimeByDay = {}
  for (const k of daysBetween(from, to)) if (all[k]) out[k] = { ...all[k] }
  return out
}

export function flush(): void {
  if (!dirty || !buckets) return
  // Descarta dias antigos.
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - KEEP_DAYS)
  const min = dayKey(cutoff)
  for (const k of Object.keys(buckets)) if (k < min) delete buckets[k]
  saveTimeBuckets(buckets)
  dirty = false
  lastFlush = Date.now()
}

function tick(): void {
  const now = Date.now()
  const elapsed = lastTick ? Math.min(now - lastTick, TICK_MS * 5) : 0
  lastTick = now
  if (elapsed > 0 && counting(now) && activeProject) {
    const key = dayKey(new Date(now))
    const all = data()
    const bucket = (all[key] ??= {})
    bucket[activeProject] = (bucket[activeProject] ?? 0) + elapsed / 1000
    dirty = true
    if (now - lastNotify >= NOTIFY_MS) {
      lastNotify = now
      notify?.(summary())
    }
  }
  if (dirty && now - lastFlush >= FLUSH_MS) flush()
}

export function startTimeTracking(onChange: (s: TimeSummary) => void): void {
  notify = onChange
  lastTick = Date.now()
  timer ??= setInterval(tick, TICK_MS)
}

export function stopTimeTracking(): void {
  if (timer) clearInterval(timer)
  timer = null
  flush()
}

export function setActiveProject(id: string | null): void {
  tick()
  activeProject = typeof id === 'string' && id ? id : null
  lastInput = Date.now()
  notify?.(summary())
}

/** Projeto da aba ativa, para sugerir na captura rápida. */
export function getActiveProject(): string | null {
  return activeProject
}

export function setFocused(f: boolean): void {
  tick()
  focused = f
  if (f) lastInput = Date.now()
}

export function registerInput(): void {
  lastInput = Date.now()
}
