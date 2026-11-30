/** 0h40, 6h10, 12h05 */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds / 60))
  const h = Math.floor(total / 60)
  const m = total % 60
  return `${h}h${String(m).padStart(2, '0')}`
}

export function relativeTime(ms: number | undefined): string {
  if (!ms) return ''
  const diff = Date.now() - ms
  const min = 60_000
  const hour = 60 * min
  const day = 24 * hour
  if (diff < 5 * min) return 'agora'
  if (diff < hour) return `${Math.floor(diff / min)} min`
  if (diff < day) return `${Math.floor(diff / hour)} h`
  if (diff < 2 * day) return 'ontem'
  if (diff < 7 * day) return `${Math.floor(diff / day)} dias`
  if (diff < 30 * day) return `${Math.floor(diff / (7 * day))} sem`
  if (diff < 365 * day) {
    const months = Math.floor(diff / (30 * day))
    return months === 1 ? '1 mês' : `${months} meses`
  }
  const years = Math.floor(diff / (365 * day))
  return years === 1 ? '1 ano' : `${years} anos`
}

export function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}
