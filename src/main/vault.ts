import { promises as fs } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { shell } from 'electron'
import type {
  ProjectInfo,
  VaultChange,
  VaultIndex,
  VaultNote,
  VaultNoteMeta,
  VaultProjectNote,
  VaultSearchHit,
  VaultSummary
} from '@shared/ipc'
import { isActivePlanning } from '@shared/vaultPlanning'
import { BOM, MAX_MD_BYTES, searchNotes, splitFrontmatter, tagsOf } from './markdownMeta'

/**
 * Índice do vault do Obsidian: notas .md com frontmatter, tags e texto (para
 * busca e ligação com projetos), mantido ao vivo pelo chokidar.
 * Leituras ficam restritas à pasta do vault e a arquivos .md.
 */

const READ_CONCURRENCY = 16
const EMIT_DEBOUNCE_MS = 250

interface Entry {
  meta: VaultNoteMeta
  /** Texto em minúsculas (caminho + corpo) para busca e menções. */
  haystack: string
  body: string
  /** Arquivo inteiro, com o frontmatter como está. */
  raw: string
  /** Planejamento ativo (`status: em-planejamento`). */
  planning: boolean
}

let root: string | null = null
let entries = new Map<string, Entry>()
let watcher: FSWatcher | null = null
let notify: ((c: VaultChange) => void) | null = null
let projects: { id: string; name: string; re: RegExp }[] = []
let links = new Map<string, VaultProjectNote[]>()
let pendingPaths = new Set<string>()
let emitTimer: NodeJS.Timeout | null = null
let generation = 0

const toRel = (abs: string): string => relative(root!, abs).split(sep).join('/')

function isIgnoredRel(rel: string): boolean {
  return rel.split('/').some((seg) => seg.startsWith('.') || seg === 'node_modules')
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function loadEntry(abs: string): Promise<Entry | null> {
  try {
    const stat = await fs.stat(abs)
    if (!stat.isFile() || stat.size > MAX_MD_BYTES) return null
    const text = await fs.readFile(abs, 'utf8')
    const rel = toRel(abs)
    const { fm, body } = splitFrontmatter(text)
    const projetoRaw = fm['projeto'] ?? fm['project']
    const meta: VaultNoteMeta = {
      path: rel,
      title: basename(rel, '.md'),
      mtime: stat.mtimeMs,
      tags: tagsOf(fm, body),
      projeto: typeof projetoRaw === 'string' ? projetoRaw : null
    }
    const planning = isActivePlanning(fm['status'] ?? fm['estado'], rel)
    return { meta, body, raw: text, planning, haystack: `${rel}\n${body}`.toLowerCase() }
  } catch {
    return null
  }
}

async function walk(dir: string, out: string[]): Promise<void> {
  let list: import('node:fs').Dirent[]
  try {
    list = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const d of list) {
    if (d.name.startsWith('.') || d.name === 'node_modules') continue
    const abs = join(dir, d.name)
    if (d.isDirectory()) await walk(abs, out)
    else if (d.isFile() && d.name.toLowerCase().endsWith('.md')) out.push(abs)
  }
}

function recomputeLinks(): void {
  const next = new Map<string, VaultProjectNote[]>()
  for (const p of projects) {
    const lname = p.name.toLowerCase()
    const list: VaultProjectNote[] = []
    for (const e of entries.values()) {
      const byFm = e.meta.projeto !== null && e.meta.projeto.trim().toLowerCase() === lname
      if (byFm || p.re.test(e.haystack)) {
        list.push({ path: e.meta.path, title: e.meta.title, mtime: e.meta.mtime, reason: byFm ? 'frontmatter' : 'mention', planning: e.planning })
      }
    }
    list.sort((a, b) => (a.reason === b.reason ? b.mtime - a.mtime : a.reason === 'frontmatter' ? -1 : 1))
    if (list.length) next.set(p.id, list)
  }
  links = next
}

export function getVaultSummary(): VaultSummary {
  const map: Record<string, number> = {}
  for (const [id, list] of links) map[id] = list.length
  return { available: root !== null, name: root ? basename(root) : null, noteCount: entries.size, projects: map }
}

function scheduleEmit(paths: string[]): void {
  for (const p of paths) pendingPaths.add(p)
  if (emitTimer) clearTimeout(emitTimer)
  emitTimer = setTimeout(() => {
    emitTimer = null
    recomputeLinks()
    const changed = [...pendingPaths]
    pendingPaths = new Set()
    notify?.({ paths: changed, summary: getVaultSummary() })
  }, EMIT_DEBOUNCE_MS)
}

export async function stopVault(): Promise<void> {
  const w = watcher
  watcher = null
  if (w) await w.close().catch(() => undefined)
}

export async function startVault(dir: string, onChange?: (c: VaultChange) => void): Promise<void> {
  if (onChange) notify = onChange
  const gen = ++generation
  await stopVault()
  entries = new Map()
  links = new Map()
  root = null
  const target = dir?.trim()
  if (!target) {
    scheduleEmit([])
    return
  }
  try {
    if (!(await fs.stat(target)).isDirectory()) throw new Error('não é pasta')
  } catch {
    scheduleEmit([])
    return
  }
  root = resolve(target)

  const files: string[] = []
  await walk(root, files)
  const next = new Map<string, Entry>()
  for (let i = 0; i < files.length; i += READ_CONCURRENCY) {
    const batch = await Promise.all(files.slice(i, i + READ_CONCURRENCY).map(loadEntry))
    for (const e of batch) if (e) next.set(e.meta.path, e)
  }
  if (gen !== generation) return // outra pasta foi configurada no meio
  entries = next

  watcher = watch(root, {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
    ignored: (p, stats) => {
      const rel = toRel(p)
      if (!rel || rel.startsWith('..')) return false
      if (isIgnoredRel(rel)) return true
      return !!stats?.isFile() && !rel.toLowerCase().endsWith('.md')
    }
  })
  const upsert = async (abs: string): Promise<void> => {
    if (!abs.toLowerCase().endsWith('.md')) return
    const e = await loadEntry(abs)
    const rel = toRel(abs)
    if (e) entries.set(rel, e)
    else entries.delete(rel)
    scheduleEmit([rel])
  }
  watcher.on('add', (p) => void upsert(p))
  watcher.on('change', (p) => void upsert(p))
  watcher.on('unlink', (p) => {
    const rel = toRel(p)
    entries.delete(rel)
    scheduleEmit([rel])
  })
  watcher.on('unlinkDir', (p) => {
    const prefix = toRel(p) + '/'
    const gone = [...entries.keys()].filter((k) => k.startsWith(prefix))
    for (const k of gone) entries.delete(k)
    scheduleEmit(gone)
  })
  watcher.on('error', () => undefined)

  scheduleEmit([])
}

export function setVaultProjects(list: ProjectInfo[]): void {
  projects = list.map((p) => ({
    id: p.id,
    name: p.name,
    // Nome como palavra inteira (letras, números e _ não podem encostar).
    re: new RegExp(`(?:^|[^\\p{L}\\p{N}_])${escapeRe(p.name.toLowerCase())}(?:[^\\p{L}\\p{N}_]|$)`, 'u')
  }))
  scheduleEmit([])
}

export function getVaultIndex(): VaultIndex | null {
  if (!root) return null
  const notes = [...entries.values()].map((e) => e.meta).sort((a, b) => a.path.localeCompare(b.path, 'pt-BR'))
  return { name: basename(root), notes }
}

/** Caminho absoluto seguro para uma nota (dentro do vault, .md, sem pastas ocultas). */
function safeAbs(rel: string): string | null {
  if (!root || typeof rel !== 'string' || !rel.toLowerCase().endsWith('.md')) return null
  const clean = rel.replace(/\\/g, '/')
  if (clean.split('/').some((seg) => seg === '..' || seg === '' || seg.startsWith('.'))) return null
  const abs = resolve(root, clean)
  return abs.startsWith(root + sep) ? abs : null
}

/** Notas dentro de uma pasta do vault (sem diferenciar maiúsculas), com o texto inteiro. */
export function notesUnder(folder: string): { path: string; raw: string }[] {
  const prefix = `${folder}/`.toLowerCase()
  const out: { path: string; raw: string }[] = []
  for (const e of entries.values()) if (e.meta.path.toLowerCase().startsWith(prefix)) out.push({ path: e.meta.path, raw: e.raw })
  return out
}

export const notePaths = (): string[] => [...entries.keys()]

/** Texto atual no disco (não o do índice) e o caminho absoluto. */
export async function readRawNote(rel: string): Promise<{ abs: string; raw: string } | null> {
  const abs = safeAbs(rel)
  if (!abs) return null
  try {
    const stat = await fs.stat(abs)
    if (!stat.isFile() || stat.size > MAX_MD_BYTES) return null
    return { abs, raw: await fs.readFile(abs, 'utf8') }
  } catch {
    return null
  }
}

export async function readNote(rel: string): Promise<VaultNote | null> {
  const abs = safeAbs(rel)
  if (!abs) return null
  try {
    const stat = await fs.stat(abs)
    if (!stat.isFile() || stat.size > MAX_MD_BYTES) return null
    const text = await fs.readFile(abs, 'utf8')
    const { fm, body, offset } = splitFrontmatter(text)
    return { path: toRel(abs), title: basename(abs, '.md'), mtime: stat.mtimeMs, body, frontmatter: fm, absPath: abs, bodyLineOffset: offset }
  } catch {
    return null
  }
}

export function searchVault(query: string): VaultSearchHit[] {
  return searchNotes(entries.values(), query)
}

export function getProjectNotes(projectId: string): VaultProjectNote[] {
  return links.get(projectId) ?? []
}

export function openInObsidian(rel: string): void {
  const abs = safeAbs(rel)
  if (!abs || !root) return
  const file = toRel(abs).replace(/\.md$/i, '')
  const url = `obsidian://open?vault=${encodeURIComponent(basename(root))}&file=${encodeURIComponent(file)}`
  void shell.openExternal(url)
}

const TASK_LINE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\].*)$/

/**
 * Marca/desmarca uma tarefa: só altera o caractere da caixa na linha indicada,
 * e só se a linha for mesmo uma tarefa.
 */
export async function toggleTask(rel: string, bodyLine: number, checked: boolean): Promise<boolean> {
  const abs = safeAbs(rel)
  if (!abs || !Number.isInteger(bodyLine) || bodyLine < 1) return false
  try {
    const text = await fs.readFile(abs, 'utf8')
    const { offset } = splitFrontmatter(text)
    const eol = text.includes('\r\n') ? '\r\n' : '\n'
    const lines = text.split(/\r?\n/)
    const idx = offset + bodyLine - 1
    const raw = lines[idx]
    if (raw === undefined) return false
    const bom = idx === 0 && raw.startsWith(BOM) ? BOM : ''
    const m = raw.slice(bom.length).match(TASK_LINE)
    if (!m) return false
    if ((m[2] !== ' ') === checked) return true
    lines[idx] = bom + m[1] + (checked ? 'x' : ' ') + m[3]
    await fs.writeFile(abs, lines.join(eol), 'utf8')
    return true
  } catch {
    return false
  }
}
