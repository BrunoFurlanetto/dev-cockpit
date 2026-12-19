import { promises as fs } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { dailyMarkdown, mergeDailyFile, sanitizeDailyDir, type DailyProject, type DailySummary } from '@shared/dailySummary'
import { addDays, parseDay } from '@shared/dates'
import type { SaveResult } from '@shared/ipc'
import { buildReport, type Report } from '@shared/report'
import { getConfig } from './config'
import { gitCommitsBetween } from './git'
import { listProjects } from './projects'
import { allTodos, getDoneLog, getPomodoroLog } from './state'
import { timeRange } from './time'
import { doneBetween } from './todoLog'

/** Relatório de tempo e resumo do dia, montados com o que o cockpit já registra. */

const GIT_CONCURRENCY = 6

export const getReport = (from: string, to: string): Report => buildReport(from, to, timeRange(from, to), getPomodoroLog())

export async function getDaily(day: string): Promise<DailySummary> {
  const start = parseDay(day)
  if (!start) throw new Error('Data inválida')
  const end = addDays(start, 1)
  const map = new Map<string, DailyProject>()
  const row = (id: string): DailyProject => {
    let p = map.get(id)
    if (!p) map.set(id, (p = { id, seconds: 0, pomodoros: 0, done: [], commits: [] }))
    return p
  }
  for (const p of getReport(day, day).projects) Object.assign(row(p.id), { seconds: p.seconds, pomodoros: p.pomodoros })
  for (const t of doneBetween(allTodos(), getDoneLog(), start.getTime(), end.getTime())) {
    row(t.projectId).done.push({ id: t.id, text: t.text, doneAt: t.doneAt })
  }
  // Só pastas que são repositório: numa pasta comum o git subiria até um repositório de cima.
  const repos = (await listProjects(getConfig().projectsDir)).filter((p) => p.branch !== null)
  const failed: string[] = []
  for (let i = 0; i < repos.length; i += GIT_CONCURRENCY) {
    await Promise.all(
      repos.slice(i, i + GIT_CONCURRENCY).map(async (p) => {
        const commits = await gitCommitsBetween(p.path, start, new Date(end.getTime() - 1000))
        if (commits === null) failed.push(p.name)
        else if (commits.length) row(p.id).commits = commits
      })
    )
  }
  const projects = [...map.values()]
    .filter((p) => p.seconds >= 60 || p.pomodoros || p.done.length || p.commits.length)
    .sort((a, b) => b.seconds - a.seconds || b.commits.length - a.commits.length || a.id.localeCompare(b.id, 'pt-BR'))
  const sum = (f: (p: DailyProject) => number): number => projects.reduce((n, p) => n + f(p), 0)
  return {
    day,
    projects,
    failed,
    seconds: sum((p) => p.seconds),
    pomodoros: sum((p) => p.pomodoros),
    done: sum((p) => p.done.length),
    commits: sum((p) => p.commits.length)
  }
}

export async function saveDaily(day: string): Promise<SaveResult> {
  const cfg = getConfig()
  if (!cfg.vaultDir) return { ok: false, canceled: false, message: 'Configure a pasta do vault para salvar o resumo.' }
  const root = resolve(cfg.vaultDir)
  try {
    // Vault desconectado não deve nascer de novo como pasta vazia.
    if (!(await fs.stat(root)).isDirectory()) throw new Error('O vault não é uma pasta.')
    const rel = `${sanitizeDailyDir(cfg.dailyDir)}/${day}.md`
    const file = join(root, rel)
    if (!file.startsWith(root + sep)) throw new Error('Pasta do resumo inválida.')
    const markdown = dailyMarkdown(await getDaily(day))
    const current = await fs.readFile(file, 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null
      throw e // existe mas não deu para ler: não sobrescrever
    })
    await fs.mkdir(dirname(file), { recursive: true })
    await fs.writeFile(file, mergeDailyFile(current, markdown), 'utf8')
    return { ok: true, path: rel }
  } catch (e) {
    return { ok: false, canceled: false, message: e instanceof Error ? e.message : String(e) }
  }
}
