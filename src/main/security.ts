import { constants, promises as fs, unwatchFile, watchFile } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import type { ActionResult, Finding, Protection, SecretStatus, SecurityView } from '@shared/sdd'
import { loadSpecs, vaultLink } from './features'
import { historyFindings, historyId, historyProject, parseGitleaks, parseHistoryTsv, parseReport, parseStatusTsv, STATUS_COLUMNS, statusRow, type HistoryItem } from './securityCore'
import { rawFrontmatter } from './specCore'
import { gitShell, runTool } from './tool'
import { getVaultSummary, notesUnder } from './vault'

/**
 * Tela Segurança. O histórico vem do TSV da varredura geral e, quando você
 * pede, do gitleaks; o resultado da varredura fica só na memória. A situação
 * de cada achado fica no situacao-achados.tsv, que a skill tratar-segredo também usa.
 */

const HISTORY_TSV = (): string => join(homedir(), '.protecao-segredos-backup', 'achados-historico.tsv')
const STATUS_TSV = (): string => join(homedir(), '.protecao-segredos-backup', 'situacao-achados.tsv')
const TEST_SCRIPT = (): string => join(homedir(), '.claude', 'skills', 'iniciar-projeto', 'scripts', 'testar-protecao.sh')
const SCAN_TIMEOUT_MS = 5 * 60_000

const scans = new Map<string, { items: HistoryItem[]; at: number }>()
const tested = new Map<string, Protection>()
const busy = new Set<string>()

const fail = (message: string): ActionResult => ({ ok: false, canceled: false, message })
const exists = (p: string): Promise<boolean> => fs.access(p, constants.R_OK).then(() => true, () => false)

/** null = arquivo ausente; 'unreadable' = sem as colunas esperadas. */
async function readHistory(): Promise<HistoryItem[] | null | 'unreadable'> {
  const text = await fs.readFile(HISTORY_TSV(), 'utf8').catch(() => null)
  return text === null ? null : (parseHistoryTsv(text) ?? 'unreadable')
}

type StatusRow = { item: HistoryItem; status: SecretStatus }

/** Ausente = ninguém marcou nada ainda. */
async function readStatuses(): Promise<StatusRow[] | 'unreadable'> {
  try {
    return parseStatusTsv(await fs.readFile(STATUS_TSV(), 'utf8')) ?? 'unreadable'
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? [] : 'unreadable'
  }
}

/** Avisa quando a skill (ou outra janela) registra uma situação. */
export function watchStatuses(cb: () => void): () => void {
  const path = STATUS_TSV()
  const onStat = (a: { mtimeMs: number }, b: { mtimeMs: number }): void => {
    if (a.mtimeMs !== b.mtimeMs) cb()
  }
  watchFile(path, { interval: 3000, persistent: false }, onStat)
  return () => unwatchFile(path, onStat)
}

const ofProject = (items: HistoryItem[], projectId: string): HistoryItem[] => {
  const id = projectId.toLowerCase()
  // Mesmo nome de projeto nas duas fontes: é o que casa o id do achado.
  return items.filter((h) => historyProject(h.project) === id).map((h) => ({ ...h, project: projectId }))
}

function findingsOf(projectId: string, history: HistoryItem[], statuses: StatusRow[]): Finding[] {
  const last: Record<string, { status: SecretStatus }> = {}
  for (const s of statuses) for (const h of ofProject([s.item], projectId)) last[historyId(h)] = { status: s.status }
  return historyFindings([...ofProject(history, projectId), ...(scans.get(projectId)?.items ?? [])], last)
}

export async function historyPending(ids: string[]): Promise<Record<string, number>> {
  const [h, s] = await Promise.all([readHistory(), readStatuses()])
  const items = Array.isArray(h) ? h : []
  const statuses = Array.isArray(s) ? s : []
  return Object.fromEntries(ids.map((id) => [id, findingsOf(id, items, statuses).filter((f) => !f.resolved).length]))
}

/** O que o git diz do repositório, em palavras; null = tudo certo. */
async function gitProblem(cwd: string): Promise<string | null> {
  const r = await runTool('git', ['rev-parse', '--git-dir'], cwd, 10_000)
  if (r.code === 0) return null
  if (r.code === null) return 'O git não respondeu.'
  if (/dubious ownership/i.test(r.stderr))
    return 'O git recusa esta pasta porque ela pertence a outro usuário do Windows (dubious ownership). Libere com git config --global --add safe.directory, se confiar nela.'
  return 'Esta pasta ainda não é um repositório git.'
}

export async function protectionOf(projectId: string, cwd: string): Promise<Protection> {
  const problem = await gitProblem(cwd)
  if (problem) return { state: 'unknown', tested: false, message: problem }
  const last = tested.get(projectId)
  if (last) return last
  const r = await runTool('git', ['config', '--type=path', '--get', 'core.hooksPath'], cwd, 10_000)
  const path = r.code === 0 ? r.stdout.trim() : ''
  if (!path) return { state: 'inactive', tested: false, message: 'Nenhum core.hooksPath vale para este repositório: commits e pushes não são conferidos.' }
  const dir = isAbsolute(path) ? path : join(cwd, path)
  const missing: string[] = []
  for (const h of ['pre-commit', 'pre-push']) if (!(await exists(join(dir, h)))) missing.push(h)
  if (missing.length) return { state: 'inactive', tested: false, message: `Falta ${missing.join(' e ')} em ${dir}.` }
  return { state: 'active', tested: false, message: 'Hooks pre-commit e pre-push configurados. Teste para confirmar que bloqueiam.' }
}

export async function securityView(projectId: string, cwd: string): Promise<SecurityView> {
  const link = await vaultLink(projectId, cwd)
  const vaultAvailable = getVaultSummary().available
  const notices: string[] = []
  const findings: Finding[] = []
  if (link.folder) {
    const notes = new Map(notesUnder(link.folder).map((n) => [n.path, n.raw.replace(/^\uFEFF/, '')]))
    for (const s of loadSpecs(link.folder)) {
      if (s.state.group === 'archived' || !s.securityPath) continue
      const raw = notes.get(s.securityPath) ?? ''
      const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '')
      const r = parseReport(s.slug, s.securityPath, body, rawFrontmatter(raw))
      if (r.critical === null) notices.push(`${s.slug}: o relatório não informa criticos_abertos; confira a nota.`)
      findings.push(...r.findings)
    }
  }
  const [history, statuses] = await Promise.all([readHistory(), readStatuses()])
  if (history === null) notices.push('A varredura geral do histórico (achados-historico.tsv) não foi encontrada nesta máquina.')
  if (history === 'unreadable') notices.push('O arquivo achados-historico.tsv está num formato que o cockpit não reconhece.')
  if (statuses === 'unreadable') notices.push('O arquivo situacao-achados.tsv está num formato que o cockpit não reconhece: os segredos aparecem como pendentes.')
  findings.push(...findingsOf(projectId, Array.isArray(history) ? history : [], Array.isArray(statuses) ? statuses : []))
  const rank = { critical: 0, secret: 1, high: 2, medium: 3, low: 4 }
  findings.sort((a, b) => Number(a.resolved) - Number(b.resolved) || rank[a.severity] - rank[b.severity])
  return { vaultAvailable, link, protection: await protectionOf(projectId, cwd), findings, notices, scannedAt: scans.get(projectId)?.at ?? null }
}

/** Uma operação por vez em cada projeto. */
async function exclusive(key: string, fn: () => Promise<ActionResult>): Promise<ActionResult> {
  if (busy.has(key)) return fail('Já está em andamento.')
  busy.add(key)
  try {
    return await fn()
  } finally {
    busy.delete(key)
  }
}

/** Roda o testar-protecao.sh (índice temporário, chave falsa, sem resíduo). */
export function testProtection(projectId: string, cwd: string): Promise<ActionResult> {
  return exclusive(`test:${projectId}`, async () => {
    const problem = await gitProblem(cwd)
    if (problem) return fail(problem)
    if (!(await exists(TEST_SCRIPT()))) return fail('O testar-protecao.sh da skill iniciar-projeto não foi encontrado.')
    const sh = await gitShell(cwd)
    if (!sh) return fail('O sh do Git não foi encontrado.')
    const r = await runTool(sh, [TEST_SCRIPT().replace(/\\/g, '/'), '.'], cwd, 120_000)
    if (r.code === 0) {
      const message = 'Commits e pushes deste projeto estão protegidos.'
      tested.set(projectId, { state: 'active', tested: true, message })
      return { ok: true, message }
    }
    if (r.code !== 1) return fail('Não foi possível testar a proteção neste repositório.')
    const why = r.stdout.split(/\r?\n/).find((l) => /^\s*(FALHOU|INATIVA)/.test(l))?.trim()
    const message = why ? `Proteção inativa. ${why.slice(0, 300)}` : 'Proteção inativa: o teste passou pelos hooks sem ser barrado.'
    tested.set(projectId, { state: 'inactive', tested: true, message })
    return fail(message)
  })
}

export function scanHistory(projectId: string, cwd: string): Promise<ActionResult> {
  return exclusive(`scan:${projectId}`, async () => {
    const problem = await gitProblem(cwd)
    if (problem) return fail(problem)
    if ((await runTool('git', ['rev-parse', '-q', '--verify', 'HEAD'], cwd, 10_000)).code !== 0) return fail('O repositório ainda não tem commits.')
    const own = join(cwd, '.gitleaks.toml')
    const global = join(homedir(), '.git-hooks', 'gitleaks.toml')
    const config = (await exists(own)) ? own : (await exists(global)) ? global : null
    const args = ['git', '--redact', '--no-banner', ...(config ? ['--config', config] : []), '--report-format', 'json', '--report-path', '-', '.']
    const r = await runTool('gitleaks', args, cwd, SCAN_TIMEOUT_MS)
    // 1 = há achados. A saída de erro não é repassada: pode citar trechos do repositório.
    if (r.code !== 0 && r.code !== 1) return fail(r.code === null ? 'O gitleaks não foi encontrado ou passou do tempo.' : 'O gitleaks terminou com erro.')
    let items: HistoryItem[]
    try {
      items = parseGitleaks(r.stdout.trim() || '[]', projectId)
    } catch {
      return fail('Não foi possível ler a resposta do gitleaks.')
    }
    scans.set(projectId, { items, at: Date.now() })
    const n = historyFindings(items, {}).length
    return { ok: true, message: n ? `Varredura concluída: ${n} ${n === 1 ? 'achado' : 'achados'} no histórico.` : 'Varredura concluída: nenhum segredo no histórico.' }
  })
}

/** Acrescenta a situação ao arquivo; nunca altera nem apaga linhas. */
export function markSecret(projectId: string, id: string, status: unknown): Promise<ActionResult> {
  return exclusive('mark', async () => {
    if (status !== 'pending' && status !== 'revoked' && status !== 'false-positive') return fail('Situação inválida.')
    const history = await readHistory()
    // A linha do TSV geral vem primeiro: a chave gravada é igual à dele, como na skill.
    const listed = (Array.isArray(history) ? history : []).find((h) => ofProject([h], projectId).some((x) => historyId(x) === id))
    const item = listed ?? scans.get(projectId)?.items.find((h) => historyId(h) === id)
    if (!item) return fail('Achado não encontrado.')
    const now = new Date()
    const row = statusRow(item, status, new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10))
    if (!row) return fail('O nome do arquivo tem caracteres que não cabem no registro.')
    const path = STATUS_TSV()
    try {
      const text = await fs.readFile(path, 'utf8').catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return ''
        throw e
      })
      if (parseStatusTsv(text) === null) return fail('O situacao-achados.tsv está num formato desconhecido; nada foi gravado.')
      await fs.mkdir(dirname(path), { recursive: true })
      const head = text.trim() ? (text.endsWith('\n') ? '' : '\n') : STATUS_COLUMNS.join('\t') + '\n'
      await fs.appendFile(path, head + row, 'utf8')
    } catch {
      return fail('Não foi possível gravar o situacao-achados.tsv.')
    }
    return { ok: true, message: 'Situação registrada em situacao-achados.tsv.' }
  })
}
