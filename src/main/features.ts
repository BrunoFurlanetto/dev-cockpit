import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ProjectInfo } from '@shared/ipc'
import type { ActionResult, Criterion, FeatureDetail, FeatureList, FeatureSummary, ProjectAlerts, ProjectDraft, VaultLink } from '@shared/sdd'
import { parseDraft } from './draftCore'
import { criticalCount } from './securityCore'
import { coverText, featureSteps, findSpecs, headline, implementationStarted, looseName, mergeCriteria, parseCoverage, parseStage, rawFrontmatter, readyToClose, sidePath, specState, stagesOf, usesStage, vaultPathFrom, type Coverage, type SpecFile, type SpecState, type Stage } from './specCore'
import { getVaultLinks, setVaultLink } from './state'
import { pythonCommands, runTool } from './tool'
import { getVaultSummary, notePaths, notesUnder, readRawNote } from './vault'
import { historyPending } from './security'

/**
 * Tela Features: tudo é lido do vault a cada consulta; nada é copiado para o
 * estado do cockpit. A única escrita é a aprovação, feita pelo mesmo script
 * que os agentes conferem (checar-cobertura.py).
 */

// ---------- Ligação repositório ↔ vault ----------

const LINK_FILES = ['CLAUDE.md', join('.claude', 'rules', 'agentes-bruno.md')]

async function declaredFolder(dir: string): Promise<string | null> {
  for (const f of LINK_FILES) {
    const text = await fs.readFile(join(dir, f), 'utf8').catch(() => null)
    const folder = text && vaultPathFrom(text)
    if (folder) return folder
  }
  return null
}

/** Pasta declarada na raiz ou, se só um repositório de dentro declarar, a dele. */
async function linkFromFiles(cwd: string): Promise<string | null> {
  const own = await declaredFolder(cwd)
  if (own) return own
  const dirs = (await fs.readdir(cwd, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules')
  const inner = new Set((await Promise.all(dirs.slice(0, 40).map((d) => declaredFolder(join(cwd, d.name))))).filter((x): x is string => !!x))
  return inner.size === 1 ? [...inner][0] : null
}

/** Pastas do vault com cara de projeto: têm features/, memory.md ou rascunho. */
function projectFolders(): string[] {
  const out = new Map<string, string>()
  for (const p of notePaths()) {
    const m = p.match(/^(.+?)\/(?:features\/|(?:memory|session-log|rascunho-planejamento)\.md$)/i)
    if (m) out.set(m[1].toLowerCase(), m[1])
  }
  return [...out.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'))
}

const baseName = (folder: string): string => folder.slice(folder.lastIndexOf('/') + 1)

export async function vaultLink(projectId: string, cwd: string): Promise<VaultLink> {
  const candidates = projectFolders()
  const declared = await linkFromFiles(cwd)
  if (declared) {
    const real = candidates.find((c) => c.toLowerCase() === declared.toLowerCase())
    return { folder: real ?? declared, source: 'file', candidates }
  }
  const saved = getVaultLinks()[projectId]
  if (saved && candidates.includes(saved)) return { folder: saved, source: 'saved', candidates }
  const same = candidates.filter((c) => looseName(baseName(c)) === looseName(projectId))
  return same.length === 1 ? { folder: same[0], source: 'name', candidates } : { folder: null, source: null, candidates }
}

export function linkProject(projectId: string, folder: string | null): void {
  if (folder === null || projectFolders().includes(folder)) setVaultLink(projectId, folder)
}

// ---------- Leitura das specs ----------

interface Loaded extends SpecFile {
  raw: string
  state: SpecState
  coverage: Coverage | null
  coveragePath: string | null
  critical: number | null
  securityPath: string | null
  stage: Stage | null
  stagePath: string | null
  criteria: Criterion[]
}

const noBom = (s: string): string => s.replace(/^\uFEFF/, '')

export function loadSpecs(folder: string): Loaded[] {
  const notes = new Map(notesUnder(folder).map((n) => [n.path.toLowerCase(), { path: n.path, raw: noBom(n.raw) }]))
  const siblings = [...notes.values()]
  const files = siblings.map((n) => ({ path: n.path, tipo: rawFrontmatter(n.raw)['tipo'] ?? '' }))
  return findSpecs(folder, files).map((f) => {
    const raw = notes.get(f.path.toLowerCase())!.raw
    const cov = notes.get(sidePath(f.path, 'cobertura').toLowerCase())
    const sec = notes.get(sidePath(f.path, 'seguranca').toLowerCase())
    const stage = notes.get(sidePath(f.path, 'etapa').toLowerCase())
    const coverage = cov ? parseCoverage(cov.raw, rawFrontmatter(cov.raw)) : null
    return {
      ...f,
      raw,
      state: specState(f.path, raw, rawFrontmatter(raw)),
      coverage,
      coveragePath: cov?.path ?? null,
      critical: sec ? criticalCount(rawFrontmatter(sec.raw)) : null,
      securityPath: sec?.path ?? null,
      stage: stage ? parseStage(rawFrontmatter(stage.raw)) : null,
      stagePath: stage?.path ?? null,
      criteria: mergeCriteria(raw, coverage, stagesOf(f.path, siblings))
    }
  })
}

function summaryOf(s: Loaded): FeatureSummary {
  const n = s.criteria.length
  const count = n ? `${n} ${n === 1 ? 'critério' : 'critérios'}` : s.state.legacy ? 'formato antigo' : 'sem critérios'
  const steps = featureSteps(s.state, s.criteria, s.coverage, s.critical, s.stage)
  const waiting = steps.find((x) => x.state === 'waiting')
  const blocked = steps.find((x) => x.state === 'blocked')
  const current = steps.find((x) => x.state === 'current')
  let sub = count
  if (s.state.group === 'waiting') sub = s.state.changedAfterApproval ? 'mudou depois da aprovação' : count
  else if (s.critical) sub = `Segurança · ${s.critical} ${s.critical === 1 ? 'crítico' : 'críticos'}`
  else if (waiting) sub = `${waiting.label} · esperando você`
  else if (s.stage && blocked) sub = `${blocked.label} · bloqueada`
  else if (s.state.group === 'progress' && (s.stage || !s.state.legacy)) sub = blocked?.label ?? current?.label ?? count
  return { path: s.path, slug: s.slug, group: s.state.group, sub, critical: s.critical }
}

export async function featureList(projectId: string, cwd: string): Promise<FeatureList> {
  const link = await vaultLink(projectId, cwd)
  const vaultAvailable = getVaultSummary().available
  if (!link.folder) return { link, vaultAvailable, features: [] }
  const features = loadSpecs(link.folder)
    .map(summaryOf)
    .sort((a, b) => a.slug.localeCompare(b.slug, 'pt-BR'))
  return { link, vaultAvailable, features }
}

export async function featureDetail(projectId: string, cwd: string, path: string): Promise<FeatureDetail | null> {
  const { folder } = await vaultLink(projectId, cwd)
  return folder ? detailIn(folder, path) : null
}

/** Spec de qualquer projeto do vault (o painel Vault mostra todos). */
export function specByPath(path: string): FeatureDetail | null {
  const folder = path.match(/^(.+?)\/features\//i)?.[1]
  return folder ? detailIn(folder, path) : null
}

function detailIn(folder: string, path: string): FeatureDetail | null {
  const s = loadSpecs(folder).find((x) => x.path === path)
  if (!s) return null
  const { title, goal } = headline(s.raw.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, ''), s.slug)
  const { group: _g, ...state } = s.state
  void _g
  const dir = s.path.slice(0, s.path.lastIndexOf('/'))
  const agents = notesUnder(`${dir}/agentes`).map((n) => ({ label: `agentes/${n.path.slice(n.path.lastIndexOf('/') + 1)}`, path: n.path }))
  return {
    ...summaryOf(s),
    ...state,
    title,
    goal,
    started: implementationStarted(s.state.group, s.stage),
    canClose: readyToClose(s.state, s.criteria, s.coverage, s.critical, s.stage),
    criteria: s.criteria,
    cover: coverText(s.criteria, s.coverage),
    coverCommit: s.coverage?.commit ?? null,
    warnings: s.coverage?.warnings ?? [],
    steps: featureSteps(s.state, s.criteria, s.coverage, s.critical, s.stage),
    stageAt: s.stage && usesStage(s.state.group) ? (s.stage.at ?? '') : null,
    notes: [
      { label: `${s.slug}.md`, path: s.path },
      ...(s.coveragePath ? [{ label: 'cobertura.md', path: s.coveragePath }] : []),
      ...(s.securityPath ? [{ label: 'seguranca.md', path: s.securityPath }] : []),
      ...(s.stagePath ? [{ label: 'etapa.md', path: s.stagePath }] : []),
      // Spec solta divide a pasta com as outras: agentes/ não é só dela.
      ...(baseName(dir).toLowerCase() === s.slug.toLowerCase() ? agents : [])
    ]
  }
}

// ---------- Aprovação ----------

const fail = (message: string): ActionResult => ({ ok: false, canceled: false, message })

export async function approveSpec(projectId: string, cwd: string, path: string, hash: string): Promise<ActionResult> {
  const { folder } = await vaultLink(projectId, cwd)
  if (!folder || !loadSpecs(folder).some((s) => s.path === path)) return fail('Spec não encontrada neste projeto.')
  // Do disco, não do índice: vale o texto que será gravado.
  const file = await readRawNote(path)
  if (!file) return fail('Não foi possível ler a spec.')
  const raw = noBom(file.raw)
  const state = specState(path, raw, rawFrontmatter(raw))
  if (state.hash !== hash) return fail('A spec mudou desde que foi aberta. Leia de novo antes de aprovar.')
  if (!state.canApprove) return fail(state.problems.length ? `Falta ajustar a spec: ${state.problems.join('; ')}.` : 'Esta spec não está esperando aprovação.')

  const script = join(homedir(), '.claude', 'scripts', 'checar-cobertura.py')
  if (!(await fs.stat(script).catch(() => null))) return fail(`Script de aprovação não encontrado: ${script}`)
  for (const py of pythonCommands()) {
    const r = await runTool(py.cmd, [...py.args, '-I', script, 'aprovar', file.abs], homedir(), 30_000)
    if (r.code === 0) {
      const after = await readRawNote(path)
      const fm = after ? rawFrontmatter(after.raw) : {}
      if (fm['aprovacao_hash'] === hash) return { ok: true, message: 'Spec aprovada.' }
      return fail('A spec mudou durante a aprovação. Abra a nota e confira antes de seguir.')
    }
    const said = `${r.stdout}\n${r.stderr}`.match(/^(?:REPROVADO|ERRO): ([\s\S]+)/m)
    if (said) return fail(said[1].trim().slice(0, 600))
  }
  return fail('O script de aprovação não rodou: Python 3 não encontrado.')
}

// ---------- Rascunho e avisos ----------

function draftIn(folder: string): ProjectDraft | null {
  const target = `${folder}/rascunho-planejamento.md`.toLowerCase()
  const n = notesUnder(folder).find((x) => x.path.toLowerCase() === target)
  return n ? parseDraft(n.path, noBom(n.raw), rawFrontmatter(n.raw)) : null
}

export async function projectDraft(projectId: string, cwd: string): Promise<ProjectDraft | null> {
  const { folder } = await vaultLink(projectId, cwd)
  return folder ? draftIn(folder) : null
}

export async function projectAlerts(projects: ProjectInfo[]): Promise<Record<string, ProjectAlerts>> {
  const out: Record<string, ProjectAlerts> = {}
  const secrets = await historyPending(projects.map((p) => p.id))
  await Promise.all(
    projects.map(async (p) => {
      const { folder } = await vaultLink(p.id, p.path)
      const specs = folder ? loadSpecs(folder).filter((s) => s.state.group !== 'archived') : []
      const draft = folder ? draftIn(folder) : null
      const a: ProjectAlerts = {
        critical: specs.reduce((n, s) => n + (s.critical ?? 0), 0),
        waiting: specs.filter((s) => s.state.group === 'waiting').length,
        secrets: secrets[p.id] ?? 0,
        draft: draft !== null && !draft.done
      }
      if (a.critical || a.waiting || a.secrets || a.draft) out[p.id] = a
    })
  )
  return out
}
