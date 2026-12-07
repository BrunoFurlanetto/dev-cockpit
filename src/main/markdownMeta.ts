import { parse as parseYaml } from 'yaml'
import type { VaultNoteMeta, VaultSearchHit } from '@shared/ipc'

/** Parsing de notas Markdown (frontmatter, tags) e busca, comum ao vault e aos docs do projeto. */

export const MAX_MD_BYTES = 512 * 1024

export const BOM = String.fromCharCode(0xfeff)

export function splitFrontmatter(text: string): { fm: Record<string, unknown>; body: string; offset: number } {
  const t = text.startsWith(BOM) ? text.slice(1) : text
  if (!t.startsWith('---')) return { fm: {}, body: t, offset: 0 }
  const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)
  if (!m) return { fm: {}, body: t, offset: 0 }
  let fm: Record<string, unknown> = {}
  try {
    const parsed = parseYaml(m[1])
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) fm = parsed as Record<string, unknown>
  } catch {
    /* frontmatter inválido: ignora */
  }
  const offset = m[0].split('\n').length - 1
  return { fm, body: t.slice(m[0].length), offset }
}

export function tagsOf(fm: Record<string, unknown>, body: string): string[] {
  const tags = new Set<string>()
  const raw = fm['tags'] ?? fm['tag']
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/) : []
  for (const t of list) if (typeof t === 'string' && t.trim()) tags.add(t.trim().replace(/^#/, ''))
  // Tags inline (#tag), fora de blocos de código.
  const noCode = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
  for (const m of noCode.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/gu)) tags.add(m[1])
  return [...tags].slice(0, 30)
}

export function searchNotes(notes: Iterable<{ meta: VaultNoteMeta; body: string }>, query: string): VaultSearchHit[] {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return []
  const hits: { hit: VaultSearchHit; score: number }[] = []
  for (const e of notes) {
    const title = e.meta.title.toLowerCase()
    const inTitle = title.includes(q)
    const bodyLower = e.body.toLowerCase()
    const idx = bodyLower.indexOf(q)
    if (!inTitle && idx < 0) continue
    let snippet = ''
    if (idx >= 0) {
      const start = Math.max(0, idx - 50)
      snippet = (start > 0 ? '…' : '') + e.body.slice(start, idx + q.length + 70).replace(/\s+/g, ' ').trim()
    }
    const score = (title === q ? 100 : 0) + (title.startsWith(q) ? 40 : 0) + (inTitle ? 30 : 0) + (idx >= 0 ? 5 : 0) + e.meta.mtime / 1e13
    hits.push({ hit: { path: e.meta.path, title: e.meta.title, snippet }, score })
  }
  return hits
    .sort((a, b) => b.score - a.score)
    .slice(0, 30)
    .map((h) => h.hit)
}
