import { useEffect, useState } from 'react'
import { currentLimits, NO_LIMITS, type ClaudeLimits, type LimitWindow } from '@shared/limits'

const when = (w: LimitWindow): string =>
  new Date(w.resetsAt).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })

/** Uso do plano do Claude; some enquanto nenhuma sessão informou. */
export function ClaudeLimit(): React.JSX.Element | null {
  const [limits, setLimits] = useState<ClaudeLimits>(NO_LIMITS)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    void window.cockpit.claude.limits().then(setLimits)
    const off = window.cockpit.claude.onLimits(setLimits)
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => {
      off()
      clearInterval(t)
    }
  }, [])
  const { fiveHour, sevenDay } = currentLimits(limits, now)
  // A janela mais apertada é a que vai parar o trabalho.
  const main = fiveHour && sevenDay ? (sevenDay.used > fiveHour.used ? sevenDay : fiveHour) : (fiveHour ?? sevenDay)
  if (!main) return null
  const pct = Math.round(main.used)
  const title = [
    fiveHour && `5 horas: ${Math.round(fiveHour.used)}% · renova ${when(fiveHour)}`,
    sevenDay && `7 dias: ${Math.round(sevenDay.used)}% · renova ${when(sevenDay)}`
  ]
    .filter(Boolean)
    .join('\n')
  return (
    <span className={`claude-limit ${pct >= 90 ? 'crit' : pct >= 70 ? 'warn' : ''}`} title={`Limite de uso do Claude\n${title}`}>
      <span>CLAUDE</span>
      <span className="bar" role="meter" aria-label="Limite de uso do Claude" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <span style={{ width: `${pct}%` }} />
      </span>
      <span>
        {pct}%{main === sevenDay ? ' · 7d' : ''}
      </span>
    </span>
  )
}
