import { createHash } from 'node:crypto'
import type { Finding, SecretStatus, Severity } from '@shared/sdd'

/**
 * Achados de segurança: relatório da feature (texto livre, só o frontmatter tem
 * formato fixo) e segredos do histórico. O valor de um segredo nunca passa
 * daqui: do histórico só saem arquivo, linha, commit e tipo.
 */

const TOKEN_PATTERNS: RegExp[] = [
  /-----BEGIN[\s\S]*?(?:-----END[^-]*-----|$)/g,
  /\b(?:gh[pousr]_|github_pat_|sk_live_|sk_test_|rk_live_|sk-|xox[abprs]-|AKIA|AIza|ya29\.|glpat-|npm_)[\w-]{8,}/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g,
  /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@]+(?=@)/gi
]
const ASSIGNED = /((?:senha|password|passwd|secret|token|api[_-]?key|chave)[\w-]*["'`]?\s*[:=]\s*["'`]?)(?!\s)([^\s"'`,;)]{6,})/gi

/** Relatório escrito por agente não deveria trazer valor de segredo; se trouxer, some daqui. */
export function maskSecrets(text: string): string {
  let out = text
  for (const re of TOKEN_PATTERNS) out = out.replace(re, (_m, prefix?: unknown) => (typeof prefix === 'string' ? `${prefix}[oculto]` : '[oculto]'))
  out = out.replace(ASSIGNED, '$1[oculto]')
  return out.replace(/\b(?=[\w+=-]*\d)(?=[\w+=-]*[a-zA-Z])[\w+=-]{32,}/g, '[oculto]')
}

const idOf = (...parts: string[]): string => createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 20)

const plain = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

function severityOf(text: string): Severity | null {
  const t = plain(text)
  if (/\b(nao|sem)[\s-]+critic/.test(t)) return 'medium'
  if (/\bcritic[oa]s?\b|\bcritical\b/.test(t)) return 'critical'
  if (/\balt[oa]s?\b|\bhigh\b/.test(t)) return 'high'
  if (/\bmedi[oa]s?\b|\bmedium\b/.test(t)) return 'medium'
  if (/\bbaix[oa]s?\b|\blow\b|\bobservac/.test(t)) return 'low'
  return null
}

const NOTHING = /^(nenhum|nada|n\/a|sem achados?|sem vulnerabilidades|—|-)/
const FILE_REF = /([\w@.-]+(?:[\\/][\w@.-]+)*\.[A-Za-z]{1,8})(?::(\d+))?/
const CLOSED = /~~|\b(corrigid|resolvid|mitigad)[oa]\b/

interface Draft {
  severity: Severity
  title: string
  detail: string[]
  closed: boolean
  /** Veio de um título (`### x`): as listas abaixo são detalhe dele. */
  heading: boolean
}

const clean = (s: string): string => s.replace(/[*`~]/g, '').replace(/^\s*(\[[ xX]\]\s*)?/, '').trim()

function draftsOf(body: string): Draft[] {
  const out: Draft[] = []
  let sev: Severity | null = null
  let sevLevel = 0
  let cur: Draft | null = null
  let head: string[] | null = null
  let fence = false
  const push = (severity: Severity, title: string, closed: boolean, heading = false): void => {
    cur = null
    if (!title || NOTHING.test(plain(title))) return
    cur = { severity, title, detail: [], closed, heading }
    out.push(cur)
  }
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      fence = !fence
      continue
    }
    // Trecho de código pode trazer o valor: fica de fora.
    if (fence) continue
    const h = line.match(/^(#{1,6})\s+(.*)$/)
    if (h) {
      head = null
      const level = h[1].length
      const s = severityOf(h[2])
      if (sev && level > sevLevel) push(s ?? sev, clean(h[2]), CLOSED.test(plain(h[2])), true)
      else {
        sev = /checklist|itens sem|resumo|sumario/.test(plain(h[2])) ? null : s
        sevLevel = level
        cur = null
      }
      continue
    }
    if (/^\s*\|/.test(line)) {
      const c = line.trim().split(/(?<!\\)\|/).slice(1, -1).map(clean)
      if (c.every((x) => /^[\s:-]*$/.test(x))) continue
      if (!head) {
        head = c.map(plain)
        continue
      }
      const col = head.findIndex((x) => /severidade|gravidade|risco|nivel/.test(x))
      const rowSev = col >= 0 ? severityOf(c[col]) : null
      const s: Severity | null = rowSev ?? sev
      if (!s) continue
      const rest = c.filter((x, i) => i !== col && x && !/^\d+$/.test(x))
      push(s, rest.find((x) => !new RegExp(`^${FILE_REF.source}$`).test(x)) ?? rest[0] ?? '', CLOSED.test(plain(line)))
      ;(cur as Draft | null)?.detail.push(rest.join(' · '))
      continue
    }
    head = null
    const b = line.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/)
    if (b && b[1].length < 2) {
      const lead = b[2].match(/^\W*(cr[ií]tic[oa]|alt[oa]|m[eé]di[oa]|baix[oa])\b\W*/i)
      const s: Severity | null = lead ? severityOf(lead[1]) : sev
      const open = cur as Draft | null
      if (open?.heading && !lead) {
        open.detail.push(clean(b[2]))
        continue
      }
      if (s) push(s, clean(lead ? b[2].slice(lead[0].length) : b[2]), CLOSED.test(plain(b[2])) || /^\[[xX]\]/.test(b[2]))
      continue
    }
    const t = clean(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''))
    if (t) (cur as Draft | null)?.detail.push(t)
  }
  return out
}

export interface ReportResult {
  findings: Finding[]
  /** null = frontmatter sem `criticos_abertos`. */
  critical: number | null
}

export function criticalCount(fm: Record<string, string>): number | null {
  const v = fm['criticos_abertos'] ?? ''
  return /^\d+$/.test(v) ? Number(v) : null
}

/** O frontmatter manda na contagem de críticos; o corpo só dá os detalhes. */
export function parseReport(slug: string, path: string, body: string, fm: Record<string, string>): ReportResult {
  const critical = criticalCount(fm)
  const findings: Finding[] = draftsOf(body).map((d) => {
    const detail = maskSecrets(d.detail.join(' ')).slice(0, 1200)
    const title = maskSecrets(d.title).slice(0, 200)
    const ref = `${title} ${detail}`.match(FILE_REF)
    return {
      id: idOf(path, d.severity, title),
      kind: 'feature',
      severity: d.severity,
      title,
      detail,
      file: ref ? ref[1] : null,
      line: ref?.[2] ? Number(ref[2]) : null,
      origin: slug,
      secretStatus: null,
      resolved: d.closed || (d.severity === 'critical' && critical === 0),
      notePath: path
    }
  })
  const listed = findings.filter((f) => f.severity === 'critical' && !f.resolved).length
  if (critical !== null && critical > listed) {
    const n = critical - listed
    findings.unshift({
      id: idOf(path, 'critical', 'resto'),
      kind: 'feature',
      severity: 'critical',
      title: n === 1 ? '1 crítico aberto no relatório' : `${n} críticos abertos no relatório`,
      detail: 'O relatório informa este número, mas os detalhes não seguem um formato que o cockpit consiga separar. Abra a nota para ler.',
      file: null,
      line: null,
      origin: slug,
      secretStatus: null,
      resolved: false,
      notePath: path
    })
  }
  return { findings, critical }
}

// ---------- Histórico ----------

export interface HistoryItem {
  project: string
  file: string
  commit: string
  type: string
  line: number | null
}

/** TSV `projeto arquivo commit tipo`. As colunas são achadas pelo cabeçalho; qualquer outra é ignorada. */
export function parseHistoryTsv(text: string): HistoryItem[] | null {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim())
  const head = (rows.shift() ?? '').split('\t').map((h) => plain(h).trim())
  const col = (n: string): number => head.indexOf(n)
  const [p, f, c, t] = [col('projeto'), col('arquivo'), col('commit'), col('tipo')]
  if (p < 0 || f < 0 || t < 0) return null
  return rows
    .map((r) => r.split('\t'))
    .filter((r) => r[p] && r[f])
    .map((r) => ({ project: r[p].trim(), file: r[f].trim(), commit: c >= 0 ? (r[c] ?? '').trim() : '', type: (r[t] ?? '').trim(), line: null }))
}

/** JSON do gitleaks: só estes campos são lidos (Match e Secret nunca). */
export function parseGitleaks(json: string, project: string): HistoryItem[] {
  const list = JSON.parse(json) as unknown
  if (!Array.isArray(list)) return []
  return list.flatMap((x): HistoryItem[] => {
    const r = x as Record<string, unknown> | null
    if (!r || typeof r['File'] !== 'string' || typeof r['RuleID'] !== 'string') return []
    return [
      {
        project,
        file: r['File'],
        commit: typeof r['Commit'] === 'string' ? r['Commit'] : '',
        type: r['RuleID'],
        line: typeof r['StartLine'] === 'number' ? r['StartLine'] : null
      }
    ]
  })
}

/** O TSV traz commit abreviado; o gitleaks, completo. */
export const historyId = (h: HistoryItem): string => idOf(h.project.toLowerCase(), h.file.replace(/\\/g, '/'), h.commit.slice(0, 7), h.type)

// ---------- Situação dos achados (situacao-achados.tsv) ----------

/** Compartilhado com a skill tratar-segredo. Só cresce: vale a última linha de cada achado. */
export const STATUS_COLUMNS = ['projeto', 'arquivo', 'commit', 'tipo', 'situacao', 'data']
const STATUS_WORDS: Record<string, SecretStatus> = { pendente: 'pending', revogado: 'revoked', 'falso-positivo': 'false-positive' }

/** null = cabeçalho desconhecido. Situação desconhecida conta como pendente. */
export function parseStatusTsv(text: string): { item: HistoryItem; status: SecretStatus }[] | null {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim())
  if (!rows.length) return []
  if (rows[0].trim() !== STATUS_COLUMNS.join('\t')) return null
  return rows
    .slice(1)
    .map((r) => r.split('\t').map((c) => c.trim()))
    .filter((c) => c.length === STATUS_COLUMNS.length && c[0] && c[1])
    .map((c) => ({
      item: { project: c[0], file: c[1], commit: c[2], type: c[3], line: null },
      status: Object.hasOwn(STATUS_WORDS, c[4]) ? STATUS_WORDS[c[4]] : 'pending'
    }))
}

/** Linha a acrescentar; null se algum campo quebraria o TSV. */
export function statusRow(h: HistoryItem, status: SecretStatus, day: string): string | null {
  const word = Object.keys(STATUS_WORDS).find((w) => STATUS_WORDS[w] === status)
  const cols = [h.project, h.file, h.commit.slice(0, 8), h.type, word ?? '', day]
  return word && !cols.some((c) => /[\u0000-\u001f\u007f]/.test(c)) ? cols.join('\t') + '\n' : null
}

const TYPE_TITLES: Record<string, string> = {
  'arquivo-env': 'Arquivo de ambiente (.env) em commit antigo',
  'django-segredo-literal': 'Chave secreta do Django em commit antigo',
  'generic-api-key': 'Chave de API em commit antigo',
  'curl-auth-header': 'Credencial em comando curl em commit antigo',
  'gcp-api-key': 'Chave do Google Cloud em commit antigo',
  jwt: 'Token JWT em commit antigo',
  'stripe-access-token': 'Chave do Stripe em commit antigo'
}

export function historyFindings(items: HistoryItem[], statuses: Record<string, { status: SecretStatus }>): Finding[] {
  const out = new Map<string, Finding>()
  for (const h of items) {
    const id = historyId(h)
    const prev = out.get(id)
    if (prev) {
      prev.line ??= h.line
      continue
    }
    const status = statuses[id]?.status ?? 'pending'
    out.set(id, {
      id,
      kind: 'history',
      severity: 'secret',
      title: TYPE_TITLES[h.type] ?? `Segredo em commit antigo (${h.type || 'tipo não informado'})`,
      detail: 'O valor pode ter saído do código, mas continua nos commits antigos. Revogado, ele deixa de servir para qualquer pessoa.',
      file: h.file,
      line: h.line,
      origin: h.commit ? h.commit.slice(0, 7) : 'histórico',
      secretStatus: status,
      resolved: status !== 'pending',
      notePath: null
    })
  }
  return [...out.values()]
}

/** `Loja`, `loja` ou `notas\MeuVault` → projeto do cockpit (primeira pasta, sem caixa). */
export const historyProject = (name: string): string => name.split(/[\\/]/)[0].toLowerCase()
