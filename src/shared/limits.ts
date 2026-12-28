/** Limite de uso do Claude, vindo do JSON da status line (`rate_limits`). */

export interface LimitWindow {
  /** 0 a 100. */
  used: number
  /** Quando a janela zera (ms). */
  resetsAt: number
}

export interface ClaudeLimits {
  fiveHour: LimitWindow | null
  sevenDay: LimitWindow | null
}

export const NO_LIMITS: ClaudeLimits = { fiveHour: null, sevenDay: null }

function windowOf(v: unknown): LimitWindow | null {
  if (!v || typeof v !== 'object') return null
  const { used_percentage: used, resets_at: resets } = v as Record<string, unknown>
  if (typeof used !== 'number' || !Number.isFinite(used)) return null
  if (typeof resets !== 'number' || !Number.isFinite(resets)) return null
  return { used: Math.min(100, Math.max(0, used)), resetsAt: resets * 1000 }
}

/** `rate_limits` pode faltar (conta sem assinatura ou antes da primeira resposta). */
export function parseLimits(payload: unknown): ClaudeLimits {
  const raw = payload && typeof payload === 'object' ? (payload as Record<string, unknown>)['rate_limits'] : null
  if (!raw || typeof raw !== 'object') return NO_LIMITS
  const r = raw as Record<string, unknown>
  return { fiveHour: windowOf(r['five_hour']), sevenDay: windowOf(r['seven_day']) }
}

const RESET_SLACK_MS = 60_000

/**
 * Várias sessões informam o mesmo limite; uma parada há tempo traz número velho.
 * Na mesma janela o uso só cresce, então vale o maior; janela mais nova substitui.
 */
function newer(a: LimitWindow | null, b: LimitWindow | null): LimitWindow | null {
  if (!a || !b) return a ?? b
  if (Math.abs(a.resetsAt - b.resetsAt) <= RESET_SLACK_MS) return b.used >= a.used ? b : a
  return b.resetsAt > a.resetsAt ? b : a
}

export function mergeLimits(cur: ClaudeLimits, next: ClaudeLimits): ClaudeLimits {
  return { fiveHour: newer(cur.fiveHour, next.fiveHour), sevenDay: newer(cur.sevenDay, next.sevenDay) }
}

/** Janela que já zerou não vale mais. */
export function currentLimits(l: ClaudeLimits, now: number): ClaudeLimits {
  const live = (w: LimitWindow | null): LimitWindow | null => (w && w.resetsAt > now ? w : null)
  return { fiveHour: live(l.fiveHour), sevenDay: live(l.sevenDay) }
}
