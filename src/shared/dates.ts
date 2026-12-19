/** Datas locais no formato 'YYYY-MM-DD' (chave dos registros por dia). */

export function dayKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 'YYYY-MM-DD' → meia-noite local, ou null se não for uma data de verdade. */
export function parseDay(key: unknown): Date | null {
  const m = typeof key === 'string' ? key.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return dayKey(d) === key ? d : null
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
}

/** Segunda-feira da semana (00:00 local). */
export function weekStart(d: Date): Date {
  return addDays(d, -((d.getDay() + 6) % 7))
}

/** Dias de `from` a `to`, inclusive. */
export function daysBetween(from: string, to: string, max = 400): string[] {
  const start = parseDay(from)
  const end = parseDay(to)
  const out: string[] = []
  if (!start || !end) return out
  for (let d = start; d <= end && out.length < max; d = addDays(d, 1)) out.push(dayKey(d))
  return out
}
