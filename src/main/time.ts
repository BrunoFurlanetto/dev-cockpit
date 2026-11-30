import type { TimeMap, TimeSummary } from '@shared/ipc'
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

export function dayKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Segunda-feira da semana atual (00:00 local). */
function weekStart(now: Date): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const dow = (d.getDay() + 6) % 7 // 0 = segunda
  d.setDate(d.getDate() - dow)
  return d
}

function counting(now: number): boolean {
  return activeProject !== null && focused && now - lastInput < IDLE_MS
}

export function summary(): TimeSummary {
  const now = new Date()
  const all = data()
  const today: TimeMap = { ...(all[dayKey(now)] ?? {}) }
  const week: TimeMap = {}
  const d = weekStart(now)
  for (let i = 0; i < 7; i++) {
    const bucket = all[dayKey(d)]
    if (bucket) for (const [p, sec] of Object.entries(bucket)) week[p] = (week[p] ?? 0) + sec
    d.setDate(d.getDate() + 1)
  }
  return { today, week }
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

export function setFocused(f: boolean): void {
  tick()
  focused = f
  if (f) lastInput = Date.now()
}

export function registerInput(): void {
  lastInput = Date.now()
}
