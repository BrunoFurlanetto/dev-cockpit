import { promises as fs, type Stats } from 'node:fs'
import { basename, relative, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import type { DocsChange, DocsIndex, VaultNote, VaultNoteMeta, VaultSearchHit } from '@shared/ipc'
import { MAX_MD_BYTES, searchNotes, splitFrontmatter, tagsOf } from './markdownMeta'
import { isIgnoredDocDir, MAX_DOC_FILES, resolveDocPath, walkDocs } from './projectDocsCore'

/**
 * Docs do projeto: índice ao vivo dos .md da pasta do projeto aberto no painel
 * (um projeto por vez). Só leitura; caminhos validados por `resolveDocPath`.
 */

const EMIT_DEBOUNCE_MS = 250

interface Entry {
  meta: VaultNoteMeta
  body: string
}

let current: { projectId: string; root: string; truncated: boolean } | null = null
let entries = new Map<string, Entry>()
let watcher: FSWatcher | null = null
/** Cancela o debounce de notificações da abertura atual. */
let stopEmit: (() => void) | null = null
/** Abertura em andamento: outra chamada para o mesmo projeto reaproveita a mesma varredura. */
let opening: { projectId: string; root: string; promise: Promise<DocsIndex> } | null = null
/** Handler de eventos do watcher atual (exposto só para testes). */
let eventHandler: ((abs: string, removed: boolean) => Promise<void>) | null = null
let generation = 0

const toRel = (root: string, abs: string): string => relative(root, abs).split(sep).join('/')

/** Entrada do índice para `abs`, só se ele resolve para dentro da raiz (barra symlink/junction para fora). */
export async function loadDocEntry(root: string, abs: string): Promise<Entry | null> {
  const rel = toRel(root, abs)
  const real = await resolveDocPath(root, rel)
  if (!real) return null
  try {
    const stat = await fs.stat(real)
    if (!stat.isFile() || stat.size > MAX_MD_BYTES) return null
    const text = await fs.readFile(real, 'utf8')
    const { fm, body } = splitFrontmatter(text)
    return { meta: { path: rel, title: basename(rel, '.md'), mtime: stat.mtimeMs, tags: tagsOf(fm, body), projeto: null }, body }
  } catch {
    return null
  }
}

function snapshot(): DocsIndex {
  const notes = [...entries.values()].map((e) => e.meta).sort((a, b) => a.path.localeCompare(b.path))
  return { projectId: current!.projectId, notes, truncated: current!.truncated }
}

function ignoredPath(root: string, abs: string, isDir: boolean): boolean {
  const rel = toRel(root, abs)
  if (!rel || rel.startsWith('..')) return false
  const segs = rel.split('/')
  const last = segs.pop()!
  return segs.some(isIgnoredDocDir) || (isDir && isIgnoredDocDir(last))
}

export async function closeProjectDocs(): Promise<void> {
  generation++
  await teardown()
}

/** Desfaz a abertura atual (watcher, fila, índice) sem mexer na geração. */
async function teardown(): Promise<void> {
  stopEmit?.()
  stopEmit = null
  eventHandler = null
  const w = watcher
  watcher = null
  current = null
  entries = new Map()
  if (w) await w.close()
}

export function _docsEventHandlerForTest(): ((abs: string, removed: boolean) => Promise<void>) | null {
  return eventHandler
}

export function openProjectDocs(projectId: string, root: string, onChange: (c: DocsChange) => void): Promise<DocsIndex> {
  if (current && current.projectId === projectId && current.root === root) return Promise.resolve(snapshot())
  if (opening && opening.projectId === projectId && opening.root === root) return opening.promise
  const promise = doOpen(projectId, root, onChange).finally(() => {
    if (opening?.promise === promise) opening = null
  })
  opening = { projectId, root, promise }
  return promise
}

async function doOpen(projectId: string, root: string, onChange: (c: DocsChange) => void): Promise<DocsIndex> {
  // Geração reservada antes de qualquer await: cada abertura tem a sua, mesmo em troca rápida de projeto.
  const gen = ++generation
  await teardown()
  const { files, truncated } = await walkDocs(root)
  const loaded = new Map<string, Entry>()
  await Promise.all(
    files.map(async (abs) => {
      const e = await loadDocEntry(root, abs)
      if (e) loaded.set(e.meta.path, e)
    })
  )
  if (gen !== generation) {
    // Outro projeto foi aberto durante a varredura.
    if (current && current.projectId === projectId) return snapshot()
    return { projectId, notes: [], truncated: false }
  }
  current = { projectId, root, truncated }
  entries = loaded

  // Fila de notificações própria desta abertura: eventos de um watcher antigo nunca caem aqui.
  let pending = new Set<string>()
  let emitTimer: NodeJS.Timeout | null = null
  stopEmit = () => {
    if (emitTimer) clearTimeout(emitTimer)
    emitTimer = null
  }
  const flush = (): void => {
    emitTimer = null
    if (gen !== generation || pending.size === 0) return
    const paths = [...pending]
    pending = new Set()
    onChange({ projectId, paths })
  }
  const touched = async (abs: string, removed: boolean): Promise<void> => {
    if (gen !== generation || !abs.toLowerCase().endsWith('.md')) return
    const rel = toRel(root, abs)
    if (removed) entries.delete(rel)
    else {
      if (!entries.has(rel) && entries.size >= MAX_DOC_FILES) return
      const e = await loadDocEntry(root, abs)
      if (gen !== generation) return
      if (e) entries.set(rel, e)
      else entries.delete(rel)
    }
    pending.add(rel)
    if (!emitTimer) emitTimer = setTimeout(flush, EMIT_DEBOUNCE_MS)
  }
  eventHandler = touched
  watcher = watch(root, {
    ignoreInitial: true,
    followSymlinks: false,
    ignored: (p: string, stats?: Stats) => ignoredPath(root, p, stats?.isDirectory() ?? false)
  })
  watcher.on('add', (p) => void touched(p, false))
  watcher.on('change', (p) => void touched(p, false))
  watcher.on('unlink', (p) => void touched(p, true))
  watcher.on('error', () => {})
  return snapshot()
}

export async function readDoc(projectId: string, rel: string): Promise<VaultNote | null> {
  if (!current || current.projectId !== projectId) return null
  const abs = await resolveDocPath(current.root, rel)
  if (!abs) return null
  try {
    const stat = await fs.stat(abs)
    if (!stat.isFile() || stat.size > MAX_MD_BYTES) return null
    const text = await fs.readFile(abs, 'utf8')
    const { fm, body, offset } = splitFrontmatter(text)
    return { path: rel, title: basename(rel, '.md'), mtime: stat.mtimeMs, body, frontmatter: fm, absPath: abs, bodyLineOffset: offset }
  } catch {
    return null
  }
}

export function searchDocs(projectId: string, query: string): VaultSearchHit[] {
  if (!current || current.projectId !== projectId) return []
  return searchNotes(entries.values(), query)
}
