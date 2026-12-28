import { createHash } from 'node:crypto'
import type { Criterion, CriterionResult, FeatureGroup, FeatureStep, StepState } from '@shared/sdd'

/**
 * Leitura das specs do fluxo SDD. As regras de seção, critérios, hash e
 * aprovação repetem as de ~/.claude/scripts/checar-cobertura.py: o cockpit só
 * lê com elas; quem grava a aprovação é o próprio script.
 */

const HASH_SECTIONS = ['criterios de aceitacao', 'fora do escopo', 'permissoes e acesso']

// Mesmos separadores de str.splitlines() e str.split() do Python (o \s do JS difere).
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/
const SPACE = '[\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]'
const SPACES = new RegExp(`${SPACE}+`, 'g')

const ACCENTS: Record<string, string> = { á: 'a', à: 'a', â: 'a', ã: 'a', é: 'e', ê: 'e', í: 'i', ó: 'o', ô: 'o', õ: 'o', ú: 'u', ç: 'c' }
const noAccent = (s: string): string => s.replace(/[áàâãéêíóôõúç]/g, (c) => ACCENTS[c])

function lines(text: string): string[] {
  const out = text.split(LINE_BREAK)
  if (out[out.length - 1] === '') out.pop()
  return out
}

/** Frontmatter como texto (o YAML transformaria um hash só de dígitos em número). */
export function rawFrontmatter(text: string): Record<string, string> {
  const m = text.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)
  const out: Record<string, string> = {}
  for (const line of m ? lines(m[1]) : []) {
    const k = line.match(/^([A-Za-z_]+):\s*(.*)$/)
    if (k) out[k[1]] = k[2].trim().replace(/^"+|"+$/g, '')
  }
  return out
}

/** Linhas da seção cujo título começa com `name`, até o próximo título do mesmo nível ou superior. */
export function section(text: string, name: string): string[] | null {
  let level = 0
  let out: string[] | null = null
  for (const line of lines(text)) {
    const t = line.match(/^(#{1,6})\s+(.*?)\s*$/)
    if (t) {
      if (out && t[1].length <= level) break
      if (!out && noAccent(t[2].toLowerCase()).startsWith(name)) {
        level = t[1].length
        out = []
        continue
      }
    }
    out?.push(line)
  }
  return out
}

export function cells(line: string): string[] {
  return line
    .trim()
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((c) => c.trim())
}

interface RawCriterion {
  id: string
  type: string
  text: string
  how: string
}

export function criteriaOf(text: string): RawCriterion[] {
  const out: RawCriterion[] = []
  for (const line of section(text, HASH_SECTIONS[0]) ?? []) {
    const c = line.trim().startsWith('|') ? cells(line) : []
    if (c.length && /^CA-\d+$/.test(c[0])) out.push({ id: c[0], type: noAccent((c[1] ?? '').toLowerCase()), text: c[2] ?? '', how: c[3] ?? '' })
  }
  return out
}

const TYPES = ['auto', 'manual', 'removido']

export function structureProblems(body: string, fm: Record<string, string>): string[] {
  const out: string[] = []
  const names: Record<string, string> = { 'criterios de aceitacao': 'Critérios de aceitação', 'fora do escopo': 'Fora do escopo', 'permissoes e acesso': 'Permissões e acesso' }
  for (const s of HASH_SECTIONS) if (section(body, s) === null) out.push(`falta a seção "${names[s]}"`)
  const list = criteriaOf(body)
  if (!list.some((c) => c.type !== 'removido')) out.push('nenhum critério com ID CA-NN e coluna Tipo')
  const ids = list.map((c) => c.id)
  for (const id of [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))].sort()) out.push(`ID repetido: ${id}`)
  for (const c of list) if (!TYPES.includes(c.type)) out.push(`${c.id}: Tipo deve ser auto, manual ou removido`)
  const last = fm['ultimo_ca'] ?? ''
  if (!/^\d+$/.test(last)) out.push('falta "ultimo_ca" no frontmatter')
  else if (ids.length && Math.max(...ids.map((i) => Number(i.slice(3)))) > Number(last)) out.push('existe ID acima de "ultimo_ca"')
  return out
}

export function approvalHash(body: string): string {
  const parts: string[] = []
  for (const name of HASH_SECTIONS) {
    parts.push('@' + name)
    for (const raw of section(body, name) ?? []) {
      const line = raw.replace(SPACES, ' ').replace(/^ | $/g, '')
      if (!line || /^[\s|:-]+$/.test(line)) continue
      parts.push(line.replace(/ ?(?<!\\)\| ?/g, '|'))
    }
  }
  return createHash('sha256').update(parts.join('\n'), 'utf8').digest('hex').slice(0, 16)
}

export interface SpecState {
  group: FeatureGroup
  status: string
  legacy: boolean
  approvedAt: string | null
  changedAfterApproval: boolean
  problems: string[]
  canApprove: boolean
  canImplement: boolean
  hash: string
}

const ARCHIVE = /^_?(archive|archived|arquivos?|arquivad[oa]s?)$/i
export const isArchivedPath = (path: string): boolean => path.split('/').slice(0, -1).some((s) => ARCHIVE.test(s))

/** Status livres das notas antigas: o que já terminou e o que está em curso. */
const FINISHED = /^(arquivad|conclui|entregue|released|mergead|implementad|cancelad)/
const RUNNING = /^em-(andamento|execucao|revisao)/

const normStatus = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')

export function specState(path: string, body: string, fm: Record<string, string>): SpecState {
  const status = fm['status'] ?? fm['estado'] ?? ''
  const s = normStatus(status)
  const typed = criteriaOf(body).some((c) => TYPES.includes(c.type))
  const legacy = !fm['aprovacao_hash'] && !fm['ultimo_ca'] && !typed
  const hash = approvalHash(body)
  const archived = isArchivedPath(path) || FINISHED.test(s)
  const base = { status, legacy, hash, approvedAt: fm['aprovado_em'] || null }

  if (legacy) {
    const released = fm['fluxo'] === 'antigo' && Boolean(fm['liberado_em'])
    const group: FeatureGroup = archived ? 'archived' : RUNNING.test(s) ? 'progress' : s === 'aprovado' ? 'approved' : 'planning'
    return { ...base, group, changedAfterApproval: false, problems: [], canApprove: false, canImplement: released && !archived }
  }

  const problems = structureProblems(body, fm)
  const recorded = Boolean(fm['aprovado_em'] && fm['aprovacao_hash'])
  const matches = recorded && fm['aprovacao_hash'] === hash
  const canImplement = !archived && !problems.length && matches && (status === 'aprovado' || status === 'em-andamento')
  const canApprove = !archived && !problems.length && !canImplement
  const group: FeatureGroup = archived
    ? 'archived'
    : canImplement
      ? status === 'aprovado'
        ? 'approved'
        : 'progress'
      : canApprove
        ? 'waiting'
        : RUNNING.test(s)
          ? 'progress'
          : 'planning'
  return { ...base, group, changedAfterApproval: recorded && !matches, problems, canApprove, canImplement }
}

// ---------- Texto da spec ----------

export function headline(body: string, slug: string): { title: string; goal: string } {
  const ls = lines(body)
  const h = ls.findIndex((l) => /^#\s+\S/.test(l))
  const title = h >= 0 ? ls[h].replace(/^#\s+/, '').trim() : slug
  let goal = ''
  for (const l of ls.slice(h + 1)) {
    const t = l.replace(/^>\s?/, '').trim()
    if (/^#{1,6}\s/.test(t)) {
      if (goal) break
      continue
    }
    if (!t || /^([-*_]{3,}|\|.*|```.*)$/.test(t)) {
      if (goal) break
      continue
    }
    goal = goal ? `${goal} ${t}` : t
    if (goal.length > 300) break
  }
  const plain = goal.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a: string, b?: string) => b ?? a).replace(/[*`]/g, '')
  return { title, goal: plain.length > 300 ? `${plain.slice(0, 299)}…` : plain }
}

// ---------- Quais notas são specs ----------

const SIDE_NOTES = /(^|\.)(seguranca|cobertura)$/i
const SPEC_TYPES = /^(planejamento|feature|feature-planning)$/i

export interface SpecFile {
  path: string
  slug: string
}

/**
 * Specs dentro de `<pasta>/features`: `x/x.md` (formato atual) ou `x.md` solto
 * (antigo). Pasta sem a nota homônima vale pelas notas `tipo: planejamento`.
 */
export function findSpecs(folder: string, files: { path: string; tipo: string }[]): SpecFile[] {
  const root = `${folder}/features/`.toLowerCase()
  const out = new Map<string, SpecFile>()
  const inside = files.filter((f) => f.path.toLowerCase().startsWith(root))
  const byLower = new Set(inside.map((f) => f.path.toLowerCase()))
  for (const f of inside) {
    let parts = f.path.slice(root.length).split('/')
    const archived = ARCHIVE.test(parts[0]) && parts.length > 1
    if (archived) parts = parts.slice(1)
    const name = parts[parts.length - 1].replace(/\.md$/i, '')
    if (SIDE_NOTES.test(name) || parts.length > 2) continue
    const dir = f.path.slice(0, f.path.lastIndexOf('/'))
    let slug = ''
    if (parts.length === 1) {
      // Solta: a versão em pasta, se existir, é a que vale.
      if (!byLower.has(`${dir}/${name}/${name}.md`.toLowerCase())) slug = name
    } else if (name.toLowerCase() === parts[0].toLowerCase()) slug = name
    else if (SPEC_TYPES.test(f.tipo) && !byLower.has(`${dir}/${parts[0]}.md`.toLowerCase())) slug = name
    if (slug) out.set(f.path, { path: f.path, slug })
  }
  return [...out.values()]
}

/** Nota ao lado da spec (`cobertura` ou `seguranca`), no formato atual ou no antigo. */
export function sidePath(specPath: string, kind: 'cobertura' | 'seguranca' | 'etapa'): string {
  const cut = specPath.lastIndexOf('/')
  const dir = specPath.slice(0, cut)
  const slug = specPath.slice(cut + 1).replace(/\.md$/i, '')
  const own = dir.slice(dir.lastIndexOf('/') + 1).toLowerCase() === slug.toLowerCase()
  return own || kind === 'cobertura' ? `${dir}/${kind}.md` : `${dir}/${slug}.${kind}.md`
}

// ---------- Cobertura ----------

export interface Coverage {
  commit: string | null
  rows: { id: string; test: string; result: CriterionResult; note: string }[]
  warnings: string[]
}

function resultOf(v: string): CriterionResult {
  const s = v.toLowerCase()
  // Passar em outra etapa não vale para este commit; falhar continua à vista.
  if (s.startsWith('outra etapa')) return s.includes('falhou') ? 'failed' : 'other'
  if (s.startsWith('passou')) return 'passed'
  if (s.startsWith('falhou')) return 'failed'
  if (s.startsWith('falta')) return 'missing'
  if (s.startsWith('manual')) return 'manual'
  return 'todo'
}

export function parseCoverage(body: string, fm: Record<string, string>): Coverage {
  const rows: Coverage['rows'] = []
  for (const line of lines(body)) {
    const c = line.startsWith('| CA-') ? cells(line) : []
    if (c.length !== 4) continue
    rows.push({ id: c[0], test: c[2].replace(/\\\|/g, '|'), result: resultOf(c[3]), note: c[3] })
  }
  const warnings = (section(body, 'avisos') ?? []).filter((l) => /^\s*-\s/.test(l)).map((l) => l.replace(/^\s*-\s+/, ''))
  return { commit: fm['commit'] || null, rows, warnings }
}

const WORST: CriterionResult[] = ['failed', 'missing', 'todo', 'other', 'manual', 'passed']

const hasTest = (r: Coverage['rows'][number]): boolean => r.test !== '' && r.test !== '—'

/** Critério → etapa, das notas `<slug>-etapa-N.md` ao lado da spec (seção "CAs desta etapa"). */
export function stagesOf(specPath: string, notes: { path: string; raw: string }[]): Record<string, number> {
  const prefix = `${specPath.replace(/\.md$/i, '')}-etapa-`.toLowerCase()
  const out: Record<string, number> = {}
  for (const n of notes) {
    const path = n.path.toLowerCase()
    const num = path.startsWith(prefix) ? path.slice(prefix.length).match(/^(\d+)\.md$/)?.[1] : undefined
    if (num) for (const id of (section(n.raw, 'cas desta etapa') ?? []).join('\n').match(/CA-\d+/g) ?? []) out[id] = Number(num)
  }
  return out
}

export function mergeCriteria(body: string, cov: Coverage | null, stages: Record<string, number> = {}): Criterion[] {
  return criteriaOf(body)
    .filter((c) => c.type !== 'removido')
    .map((c) => {
      const type = c.type === 'manual' ? 'manual' : 'auto'
      const mine = cov?.rows.filter((r) => r.id === c.id) ?? []
      const same = { id: c.id, type, text: c.text, stage: stages[c.id] ?? null } as const
      if (type === 'manual') return { ...same, how: c.how, result: mine.some((r) => r.result === 'other') ? 'other' : 'manual' }
      if (!mine.length) return { ...same, how: c.how || 'automático', result: 'todo' }
      const result = WORST.find((w) => mine.some((r) => r.result === w)) ?? 'todo'
      const tests = mine.filter(hasTest).map((r) => r.test)
      if (result === 'other') {
        const before = mine[0].note.replace(/^outra etapa:?\s*/i, '')
        return { ...same, how: [...tests, before].filter(Boolean).join(' · ') || c.how || 'automático', result }
      }
      return { ...same, how: tests.join(' · ') || mine[0].note, result }
    })
}

export function coverText(criteria: Criterion[], cov: Coverage | null): string {
  const auto = criteria.filter((c) => c.type === 'auto')
  const manual = criteria.length - auto.length
  if (!criteria.length) return 'sem critérios CA-NN'
  if (!cov) return [auto.length ? `${auto.length} ${auto.length === 1 ? 'automático' : 'automáticos'}` : '', manual ? `${manual} ${manual === 1 ? 'manual' : 'manuais'}` : ''].filter(Boolean).join(', ')
  const covered = auto.filter((c) => cov.rows.some((r) => r.id === c.id && r.result !== 'missing' && (r.result !== 'other' || hasTest(r)))).length
  return `${covered} de ${auto.length} automáticos cobertos`
}

// ---------- Etapas ----------

const STEP_NAMES: [string, string][] = [
  ['Spec', 'Marina'],
  ['Contratos', 'Dev, DBA, QA'],
  ['Código', 'Lucas, Carla'],
  ['Testes', 'Rafael'],
  ['Cobertura', 'script'],
  ['Segurança', 'Ana'],
  ['Revisão e PR', 'Pedro'],
  ['Encerramento', 'Orquestrador']
]

/** Posição de cada etapa do script em STEP_NAMES ("Spec" vem da aprovação). */
const STAGES = ['spec', 'contratos', 'codigo', 'testes', 'cobertura', 'seguranca', 'revisao', 'encerramento']
const REVIEW = STAGES.indexOf('revisao')
const SITUATIONS: Record<string, StepState> = { 'em-andamento': 'current', bloqueada: 'blocked', 'aguardando-bruno': 'waiting' }

export interface Stage {
  step: number
  state: StepState
  at: string | null
}

/** `etapa.md`, gravado por `checar-cobertura.py etapa`. Valor desconhecido → null (volta à dedução). */
export function parseStage(fm: Record<string, string>): Stage | null {
  const step = STAGES.indexOf(fm['etapa'] ?? '')
  const situation = fm['situacao'] ?? ''
  if (step < 1 || !Object.hasOwn(SITUATIONS, situation)) return null
  const at = fm['atualizado'] ?? ''
  return { step, state: SITUATIONS[situation], at: /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(at) ? at : null }
}

/** Só uma spec aprovada e em aberto segue a etapa gravada: a aprovação vem antes. */
export const usesStage = (group: SpecState['group']): boolean => group === 'approved' || group === 'progress'

/** Já em implementação: pelo status da spec ou pela etapa que o orchestrator gravou antes de o status mudar. */
export const implementationStarted = (group: SpecState['group'], stage: Stage | null): boolean => group === 'progress' || (group === 'approved' && stage !== null)

/**
 * Com `etapa.md`, vale a etapa gravada pelo orchestrator; teste que falhou e
 * crítico em aberto continuam visíveis nas outras etapas. Sem ele, a etapa é
 * deduzida dos arquivos que cada uma deixa. Contratos e código não deixam
 * rastro no vault: antes da cobertura ficam como "sem registro".
 */
export function featureSteps(state: Pick<SpecState, 'group' | 'canImplement'>, criteria: Criterion[], cov: Coverage | null, critical: number | null, stage: Stage | null = null): FeatureStep[] {
  const st: StepState[] = Array(STEP_NAMES.length).fill('pending')
  if (state.group === 'archived') st.fill('done')
  else if (!usesStage(state.group)) st[0] = 'current'
  else if (stage) {
    st.fill('done', 0, stage.step)
    if (criteria.some((c) => c.result === 'failed')) st[3] = 'blocked'
    if (critical) st[5] = 'blocked'
    st[stage.step] = stage.state
  }
  else {
    st[0] = 'done'
    if (state.group === 'approved') st[1] = 'current'
    else if (!cov) st[1] = st[2] = 'unknown'
    else {
      const auto = criteria.filter((c) => c.type === 'auto')
      const failed = auto.some((c) => c.result === 'failed')
      const passed = auto.every((c) => c.result === 'passed')
      const covered = !auto.some((c) => c.result === 'missing' || !cov.rows.some((r) => r.id === c.id))
      st[1] = st[2] = 'done'
      st[3] = failed ? 'blocked' : passed ? 'done' : 'current'
      st[4] = !covered ? 'blocked' : auto.some((c) => c.result === 'other') ? 'pending' : 'done'
      if (critical !== null) st[5] = critical > 0 ? 'blocked' : 'done'
      else if (passed && covered) st[5] = 'current'
      if (st[3] === 'done' && st[4] === 'done' && st[5] === 'done') st[6] = 'current'
    }
  }
  return STEP_NAMES.map(([label, who], i) => ({ label, who, state: st[i] }))
}

/**
 * Hora de encerrar: PR da feature inteira nas suas mãos. PR de etapa não conta,
 * porque os critérios das outras etapas ainda não passaram. Se o merge foi
 * feito, quem confere é o orchestrator.
 */
export function readyToClose(state: Pick<SpecState, 'group' | 'canImplement'>, criteria: Criterion[], cov: Coverage | null, critical: number | null, stage: Stage | null): boolean {
  if (!usesStage(state.group) || critical || criteria.some((c) => c.type === 'auto' && c.result !== 'passed')) return false
  return featureSteps(state, criteria, cov, critical, stage)[REVIEW].state === (stage ? 'waiting' : 'current')
}

// ---------- Ligação repositório ↔ vault ----------

/** `**Path do projeto:** Dev projects/X` do CLAUDE.md ou de .claude/rules/agentes-bruno.md. */
export function vaultPathFrom(text: string): string | null {
  const m = text.match(/^[\s>*-]*\**Path do projeto:?\**:?\s*(.+)$/im)
  if (!m) return null
  const p = m[1].replace(/[`*"]/g, '').trim().replace(/\\/g, '/').replace(/\/+$/, '')
  if (!p || /^(a definir|—|-)$/i.test(p) || p.startsWith('[') || /^([a-z]:|\/)/i.test(p) || p.split('/').some((s) => s === '..' || s === '')) return null
  return p
}

export const looseName = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
