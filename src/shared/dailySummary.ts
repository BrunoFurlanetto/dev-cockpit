/** Resumo do dia em Markdown e gravação entre marcadores no arquivo do vault. */

export interface DailyCommit {
  hash: string
  subject: string
  /** Só quando o autor não é você (ex.: um agente). */
  author: string | null
}

export interface DailyDone {
  id: string
  text: string
  doneAt: number
}

export interface DailyProject {
  id: string
  seconds: number
  pomodoros: number
  done: DailyDone[]
  commits: DailyCommit[]
}

export interface DailySummary {
  day: string
  seconds: number
  pomodoros: number
  done: number
  commits: number
  /** Só projetos com alguma atividade no dia. */
  projects: DailyProject[]
  /** Projetos cujo git não respondeu: os commits deles podem faltar. */
  failed: string[]
}

const hm = (seconds: number): string => {
  const m = Math.floor(seconds / 60)
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** Texto de fora (tarefa, commit) numa linha só e sem virar marcação nem quebrar os marcadores. */
const inline = (s: string): string =>
  s
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([\\`*_[\]#|])/g, '\\$1')
    .replace(/</g, '&lt;')

export function dailyMarkdown(s: DailySummary): string {
  const out = [`## Resumo de ${s.day.split('-').reverse().join('/')}`, '']
  if (s.projects.length === 0) return [...out, 'Nenhuma atividade registrada.'].join('\n')
  out.push(
    [
      `${hm(s.seconds)} no cockpit`,
      plural(s.pomodoros, 'pomodoro', 'pomodoros'),
      plural(s.done, 'tarefa concluída', 'tarefas concluídas'),
      plural(s.commits, 'commit', 'commits')
    ].join(' · ')
  )
  for (const p of s.projects) {
    const meta = [p.seconds >= 60 ? hm(p.seconds) : '', p.pomodoros ? plural(p.pomodoros, 'pomodoro', 'pomodoros') : ''].filter(Boolean)
    out.push('', `### ${inline(p.id || 'Sem projeto')}${meta.length ? ` (${meta.join(', ')})` : ''}`)
    if (p.done.length || p.commits.length) out.push('')
    for (const t of p.done) out.push(`- [x] ${inline(t.text)}`)
    for (const c of p.commits) out.push(`- \`${c.hash}\` ${inline(c.subject)}${c.author ? ` (${inline(c.author)})` : ''}`)
  }
  if (s.failed.length) out.push('', `Commits não lidos em: ${s.failed.map(inline).join(', ')}.`)
  return out.join('\n')
}

const START = '<!-- cockpit:resumo -->'
const END = '<!-- /cockpit:resumo -->'

/**
 * Coloca o resumo no arquivo do dia: troca só o bloco entre os marcadores,
 * ou acrescenta no fim quando o arquivo existe sem eles.
 */
export function mergeDailyFile(current: string | null, markdown: string): string {
  const eol = current?.includes('\r\n') ? '\r\n' : '\n'
  const block = [START, markdown, END].join('\n').replace(/\n/g, eol)
  if (current === null || !current.trim()) return block + eol
  const a = current.indexOf(START)
  const b = a < 0 ? -1 : current.indexOf(END, a)
  if (a >= 0 && b > a) return current.slice(0, a) + block + current.slice(b + END.length)
  return current.replace(/\s*$/, '') + eol + eol + block + eol
}

export const DEFAULT_DAILY_DIR = 'Dev Cockpit/Diário'

/** Pasta relativa ao vault: sem '..', sem pastas ocultas e sem caracteres proibidos no Windows. */
export function sanitizeDailyDir(input: unknown): string {
  const parts = String(input ?? '')
    .split(/[\\/]+/)
    .map((p) => p.trim().replace(/[<>:"|?*\u0000-\u001f]/g, ''))
    .filter(Boolean)
  if (parts.length === 0 || parts.some((p) => p.startsWith('.') || p.endsWith('.'))) return DEFAULT_DAILY_DIR
  return parts.join('/').slice(0, 200)
}
