import { useEffect, useState } from 'react'
import { addDays, dayKey, parseDay, weekStart } from '@shared/dates'
import { hourTicks, type Report, type ReportDay } from '@shared/report'
import { formatDuration } from '../format'

type Unit = 'week' | 'month'

const TOOLTIP_PROJECTS = 6

function period(today: string, unit: Unit, back: number): { from: string; to: string; label: string } {
  const now = parseDay(today)!
  if (unit === 'week') {
    const start = addDays(weekStart(now), -7 * back)
    const end = addDays(start, 6)
    const f = (d: Date): string => d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })
    return { from: dayKey(start), to: dayKey(end), label: `${f(start)} a ${f(end)}` }
  }
  const start = new Date(now.getFullYear(), now.getMonth() - back, 1)
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 0)
  return { from: dayKey(start), to: dayKey(end), label: start.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) }
}

const hourLabel = (h: number): string => (h < 1 && h > 0 ? `${h * 60} min` : `${String(h).replace('.', ',')} h`)
const weekday = (day: string): string => parseDay(day)!.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')

/** Barras por dia: uma cor só; o detalhe por projeto fica no hover/foco e na tabela. */
function DayChart({ days, unit }: { days: ReportDay[]; unit: Unit }): React.JSX.Element {
  const max = Math.max(0, ...days.map((d) => d.seconds))
  const ticks = hourTicks(max)
  const top = ticks[ticks.length - 1] * 3600
  const peak = days.findIndex((d) => d.seconds === max)
  return (
    <figure className="chart" aria-label="Horas por dia">
      <div className="chart-plot">
        {ticks.map((t) => (
          <div key={t} className="chart-tick" style={{ bottom: `${((t * 3600) / top) * 100}%` }}>
            <span>{hourLabel(t)}</span>
          </div>
        ))}
        <div className="chart-cols">
          {days.map((d, i) => {
            const side = i > days.length * 0.7 ? 'left' : i < days.length * 0.3 ? 'right' : ''
            return (
              <div key={d.day} className="chart-col" tabIndex={0} aria-label={`${d.day.split('-').reverse().join('/')}: ${formatDuration(d.seconds)}`}>
                <div className="chart-bar" style={{ height: `${(d.seconds / top) * 100}%` }}>
                  {i === peak && max > 0 && <span className="chart-cap">{formatDuration(d.seconds)}</span>}
                </div>
                <div className={`chart-tip ${side}`} role="tooltip">
                  <strong>{formatDuration(d.seconds)}</strong>
                  <span>
                    {weekday(d.day)}, {d.day.slice(8)}/{d.day.slice(5, 7)}
                    {d.pomodoros > 0 && ` · ${d.pomodoros} ${d.pomodoros === 1 ? 'pomodoro' : 'pomodoros'}`}
                  </span>
                  {d.projects
                    .filter((p) => p.seconds >= 60)
                    .slice(0, TOOLTIP_PROJECTS)
                    .map((p) => (
                      <span key={p.id} className="chart-tip-row">
                        <b>{formatDuration(p.seconds)}</b> {p.id || 'sem projeto'}
                      </span>
                    ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>
      <div className="chart-x" aria-hidden="true">
        {days.map((d) => (
          <span key={d.day}>{unit === 'week' ? `${weekday(d.day)} ${Number(d.day.slice(8))}` : Number(d.day.slice(8))}</span>
        ))}
      </div>
    </figure>
  )
}

export function ReportView({ today, active }: { today: string; active: boolean }): React.JSX.Element {
  const [unit, setUnit] = useState<Unit>('week')
  const [back, setBack] = useState(0)
  const [report, setReport] = useState<Report | null>(null)
  const [msg, setMsg] = useState('')
  const { from, to, label } = period(today, unit, back)

  useEffect(() => {
    setMsg('')
    if (!active) return
    let alive = true
    void window.cockpit.report
      .get(from, to)
      .then((r) => alive && setReport(r))
      .catch((e) => alive && setMsg(`Não foi possível ler o período: ${e instanceof Error ? e.message : String(e)}`))
    return () => {
      alive = false
    }
  }, [active, from, to])

  const pick = (u: Unit): void => {
    setUnit(u)
    setBack(0)
  }
  const exportCsv = async (): Promise<void> => {
    const r = await window.cockpit.report.exportCsv(from, to)
    setMsg(r.ok ? `Salvo em ${r.path}` : r.canceled ? '' : r.message)
  }
  // Durante a troca de período, o relatório anterior não pode aparecer com o rótulo novo.
  const shown = report && report.days[0]?.day === from && report.days[report.days.length - 1]?.day === to ? report : null
  const empty = shown !== null && shown.projects.length === 0

  return (
    <>
      <div className="report-filters">
        <div className="chips">
          <button className={`chip ${unit === 'week' ? 'active' : ''}`} aria-pressed={unit === 'week'} onClick={() => pick('week')}>
            Semana
          </button>
          <button className={`chip ${unit === 'month' ? 'active' : ''}`} aria-pressed={unit === 'month'} onClick={() => pick('month')}>
            Mês
          </button>
        </div>
        <button className="mini-btn" aria-label="Período anterior" onClick={() => setBack(back + 1)}>
          ‹
        </button>
        <span className="report-label">{label}</span>
        <button className="mini-btn" aria-label="Período seguinte" disabled={back === 0} onClick={() => setBack(back - 1)}>
          ›
        </button>
        <span className="field-hint report-msg" role="status">
          {msg}
        </span>
        <button className="btn" disabled={!shown || empty} onClick={() => void exportCsv()}>
          exportar CSV
        </button>
      </div>

      {shown && empty && <div className="empty">Nenhum tempo registrado neste período.</div>}
      {shown && !empty && (
        <>
          <section className="today-card">
            <div className="report-total">
              <span className="week-hours">{formatDuration(shown.seconds)}</span>
              <span className="field-hint">
                no período · {shown.pomodoros} {shown.pomodoros === 1 ? 'pomodoro' : 'pomodoros'}
              </span>
            </div>
            <DayChart days={shown.days} unit={unit} />
          </section>
          <section className="today-card">
            <table className="report-table">
              <thead>
                <tr>
                  <th>Projeto</th>
                  <th aria-label="Proporção" />
                  <th>Tempo</th>
                  <th>%</th>
                  <th>Dias</th>
                  <th>Pomodoros</th>
                </tr>
              </thead>
              <tbody>
                {shown.projects.map((p) => {
                  const share = shown.seconds ? p.seconds / shown.seconds : 0
                  return (
                    <tr key={p.id}>
                      <td>{p.id || 'sem projeto'}</td>
                      <td className="report-share">
                        <div style={{ width: `${(p.seconds / Math.max(1, shown.projects[0].seconds)) * 100}%` }} />
                      </td>
                      <td>{formatDuration(p.seconds)}</td>
                      <td>{Math.round(share * 100)}</td>
                      <td>{p.days}</td>
                      <td>{p.pomodoros}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        </>
      )}
    </>
  )
}
