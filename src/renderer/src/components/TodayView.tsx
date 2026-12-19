import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { dailyMarkdown, type DailySummary } from '@shared/dailySummary'
import { addDays, dayKey, parseDay } from '@shared/dates'
import type { ProjectInfo, TodoItem } from '@shared/ipc'
import type { PomodoroState } from '@shared/pomodoro'
import { formatDuration } from '../format'
import { usePomodoroCounts } from '../usePomodoro'
import { ReportView } from './ReportView'
import { PlayIcon } from './Icons'

export type TodayTab = 'day' | 'report'

interface Props {
  active: boolean
  tab: TodayTab
  onTab: (t: TodayTab) => void
  /** Já na ordem de exibição (abertos, fixados, recentes). */
  projects: ProjectInfo[]
  hasVault: boolean
  pomodoro: PomodoroState
  onOpen: (p: ProjectInfo) => void
}

const longDate = (d: Date): string => d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })

/** Chave do dia atual; muda sozinha à meia-noite com o app aberto. */
function useToday(): string {
  const [today, setToday] = useState(() => dayKey(new Date()))
  useEffect(() => {
    const t = setInterval(() => setToday(dayKey(new Date())), 30_000)
    return () => clearInterval(t)
  }, [])
  return today
}

/** Pendências de todos os projetos, com acréscimo rápido. */
function AllTodos({ projects, pomodoro, onOpen, active }: Pick<Props, 'projects' | 'pomodoro' | 'onOpen' | 'active'>): React.JSX.Element {
  const [todos, setTodos] = useState<Record<string, TodoItem[]> | null>(null)
  const [text, setText] = useState('')
  const [target, setTarget] = useState('')
  const counts = usePomodoroCounts(pomodoro)

  const load = useCallback(() => void window.cockpit.todos.all().then(setTodos), [])
  useEffect(() => {
    if (active) load()
  }, [active, load])
  useEffect(() => window.cockpit.todos.onChanged(load), [load])

  const groups = projects
    .map((p) => ({ p, pending: (todos?.[p.id] ?? []).filter((t) => !t.done) }))
    .filter((g) => g.pending.length > 0)
  const total = groups.reduce((n, g) => n + g.pending.length, 0)
  const projectId = projects.some((p) => p.id === target) ? target : (projects[0]?.id ?? '')

  return (
    <section className="today-card" aria-label="Pendências">
      <div className="section-head">
        <span className="label">Pendências</span>
        <span className="hint">{total === 0 ? 'tudo em dia' : `${total} em ${groups.length} ${groups.length === 1 ? 'projeto' : 'projetos'}`}</span>
        <div className="rule" />
      </div>
      <form
        className="today-add"
        onSubmit={(e) => {
          e.preventDefault()
          if (!text.trim() || !projectId) return
          void window.cockpit.todos.add(projectId, text).then((item) => item && setText(''))
        }}
      >
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="nova tarefa (Enter adiciona)" aria-label="Nova tarefa" maxLength={500} />
        <select className="input" value={projectId} onChange={(e) => setTarget(e.target.value)} aria-label="Projeto da tarefa">
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </form>
      {todos !== null && groups.length === 0 && <div className="vault-empty center">Nenhuma tarefa pendente em nenhum projeto.</div>}
      {groups.map(({ p, pending }) => (
        <div key={p.id} className="today-group">
          <button className="today-project" onClick={() => onOpen(p)} title={`Abrir ${p.name}`}>
            {p.name} <span>{pending.length}</span>
          </button>
          {pending.map((t) => (
            <div key={t.id} className={`todo-row ${pomodoro.phase === 'focus' && pomodoro.todoId === t.id ? 'focusing' : ''}`}>
              <button
                className="todo-check"
                role="checkbox"
                aria-checked={false}
                aria-label={`Concluir "${t.text}"`}
                onClick={() => void window.cockpit.todos.toggle(p.id, t.id, true)}
              >
                ☐
              </button>
              <span className="todo-text">{t.text}</span>
              <PomodoroCount n={counts[t.id]} />
              <FocusButton text={t.text} onClick={() => window.cockpit.pomodoro.start(p.id, t.id)} />
            </div>
          ))}
        </div>
      ))}
    </section>
  )
}

export function PomodoroCount({ n }: { n: number | undefined }): React.JSX.Element | null {
  return n ? (
    <span className="todo-pomos" title={`${n} ${n === 1 ? 'pomodoro concluído' : 'pomodoros concluídos'}`}>
      ◷ {n}
    </span>
  ) : null
}

export function FocusButton({ text, onClick }: { text: string; onClick: () => void }): React.JSX.Element {
  return (
    <button className="todo-del todo-focus" aria-label={`Focar em "${text}"`} title="Começar um foco nesta tarefa" onClick={onClick}>
      <PlayIcon />
    </button>
  )
}

/** Resumo de um dia: prévia, copiar e salvar no vault. */
function DayCard({ today, active, hasVault, pomodoro }: { today: string; active: boolean; hasVault: boolean; pomodoro: PomodoroState }): React.JSX.Element {
  const [offset, setOffset] = useState(0)
  const day = dayKey(addDays(parseDay(today)!, -offset))
  const [data, setData] = useState<DailySummary | null>(null)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)

  const load = useCallback(() => {
    const n = ++seq.current
    setError('')
    window.cockpit.daily
      .get(day)
      .then((d) => n === seq.current && setData(d))
      .catch((e) => n === seq.current && setError(e instanceof Error ? e.message : String(e)))
  }, [day])

  // Lê o git de todos os projetos: só com a tela à vista, e junta mudanças seguidas.
  useEffect(() => {
    if (!active) return
    const t = setTimeout(load, 150)
    return () => clearTimeout(t)
  }, [active, load, pomodoro.phase])
  useEffect(() => {
    if (!active) return
    let t: ReturnType<typeof setTimeout> | null = null
    const off = window.cockpit.todos.onChanged(() => {
      if (t) clearTimeout(t)
      t = setTimeout(load, 600)
    })
    return () => {
      off()
      if (t) clearTimeout(t)
    }
  }, [active, load])
  useEffect(() => setMsg(''), [day])

  const shown = data?.day === day ? data : null
  const when = offset === 0 ? 'hoje' : offset === 1 ? 'ontem' : day.split('-').reverse().join('/')

  const save = async (): Promise<void> => {
    setBusy(true)
    const r = await window.cockpit.daily.save(day)
    setBusy(false)
    setMsg(r.ok ? `Salvo em ${r.path}` : r.message)
  }

  return (
    <section className="today-card" aria-label="Resumo do dia">
      <div className="section-head">
        <span className="label">Resumo</span>
        <button className="mini-btn" aria-label="Dia anterior" onClick={() => setOffset(offset + 1)}>
          ‹
        </button>
        <span className="hint today-when">{when}</span>
        <button className="mini-btn" aria-label="Dia seguinte" disabled={offset === 0} onClick={() => setOffset(offset - 1)}>
          ›
        </button>
        <div className="rule" />
        <button className="mini-btn" onClick={load}>
          atualizar
        </button>
      </div>
      {error && <span className="field-hint pr-error">Não foi possível montar o resumo: {error}</span>}
      <div className="today-stats">
        <Stat label="No cockpit" value={shown ? formatDuration(shown.seconds) : '—'} />
        <Stat label="Pomodoros" value={shown ? String(shown.pomodoros) : '—'} />
        <Stat label="Concluídas" value={shown ? String(shown.done) : '—'} />
        <Stat label="Commits" value={shown ? String(shown.commits) : '—'} />
      </div>
      {!shown ? (
        !error && <div className="vault-empty center">lendo o dia…</div>
      ) : shown.projects.length === 0 ? (
        <div className="vault-empty center">Nenhuma atividade registrada neste dia.</div>
      ) : (
        shown.projects.map((p) => (
          <div key={p.id} className="today-group">
            <span className="today-project static">
              {p.id || 'Sem projeto'} <span>{p.seconds >= 60 ? formatDuration(p.seconds) : ''}</span>
            </span>
            {p.done.map((t) => (
              <div key={t.id} className="today-line">
                <span className="ok">☑</span> {t.text}
              </div>
            ))}
            {p.commits.map((c) => (
              <div key={c.hash} className="today-line">
                <code>{c.hash}</code> {c.subject}
                {c.author && <span className="today-author"> · {c.author}</span>}
              </div>
            ))}
          </div>
        ))
      )}
      {shown && shown.failed.length > 0 && <span className="field-hint">Commits não lidos em: {shown.failed.join(', ')}.</span>}
      <div className="today-actions">
        <button
          className="btn"
          disabled={!shown}
          onClick={() => {
            if (!shown) return
            void navigator.clipboard.writeText(dailyMarkdown(shown)).then(
              () => setMsg('Copiado em Markdown.'),
              () => setMsg('Não foi possível copiar.')
            )
          }}
        >
          copiar
        </button>
        <button
          className="btn"
          disabled={!shown || busy || !hasVault}
          title={hasVault ? 'Grava na nota do dia; o que você escreveu fora do bloco fica' : 'Configure a pasta do vault'}
          onClick={() => void save()}
        >
          salvar no vault
        </button>
        <span className="field-hint" role="status">
          {msg}
        </span>
      </div>
    </section>
  )
}

function Stat({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="today-stat">
      <span className="today-value">{value}</span>
      <span>{label}</span>
    </div>
  )
}

export function TodayView({ active, tab, onTab, projects, hasVault, pomodoro, onOpen }: Props): React.JSX.Element {
  const today = useToday()
  const date = useMemo(() => longDate(parseDay(today)!), [today])
  return (
    <div className="home">
      <main className="home-main">
        <div className="home-head">
          <div className="home-title">
            <span className="home-path">{date}</span>
            <h1>{tab === 'day' ? 'Meu dia' : 'Relatório de tempo'}</h1>
          </div>
          <div className="chips today-tabs">
            <button className={`chip ${tab === 'day' ? 'active' : ''}`} aria-pressed={tab === 'day'} onClick={() => onTab('day')}>
              Meu dia
            </button>
            <button className={`chip ${tab === 'report' ? 'active' : ''}`} aria-pressed={tab === 'report'} onClick={() => onTab('report')}>
              Relatório
            </button>
          </div>
        </div>
        {tab === 'day' ? (
          <div className="today-grid">
            <AllTodos projects={projects} pomodoro={pomodoro} onOpen={onOpen} active={active} />
            <DayCard today={today} active={active} hasVault={hasVault} pomodoro={pomodoro} />
          </div>
        ) : (
          <ReportView today={today} active={active} />
        )}
      </main>
    </div>
  )
}
