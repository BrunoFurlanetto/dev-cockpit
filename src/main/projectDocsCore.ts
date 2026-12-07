import { promises as fs, type Dirent } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'

/**
 * Núcleo dos docs do projeto (sem Electron): varredura dos .md da pasta do
 * projeto e resolução segura de caminhos relativos — nada fora da raiz,
 * nada que não seja .md.
 */

export const IGNORED_DOC_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
  'out',
  'build',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.turbo'
])

/** Pastas com dot que ainda são documentação útil (agentes, CLAUDE.md, templates de PR). */
const KEPT_DOT_DIRS = new Set(['.claude', '.github'])

export const MAX_DOC_FILES = 3000

export function isIgnoredDocDir(name: string): boolean {
  if (IGNORED_DOC_DIRS.has(name)) return true
  return name.startsWith('.') && !KEPT_DOT_DIRS.has(name)
}

/** Lista (caminhos absolutos) os .md da raiz, sem seguir symlinks, até `limit` arquivos. */
export async function walkDocs(root: string, limit = MAX_DOC_FILES): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = []
  let truncated = false
  const visit = async (dir: string): Promise<void> => {
    let list: Dirent[]
    try {
      list = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const d of list) {
      if (truncated) return
      if (d.isSymbolicLink()) continue
      const abs = join(dir, d.name)
      if (d.isDirectory()) {
        if (!isIgnoredDocDir(d.name)) await visit(abs)
      } else if (d.isFile() && d.name.toLowerCase().endsWith('.md')) {
        if (files.length >= limit) {
          truncated = true
          return
        }
        files.push(abs)
      }
    }
  }
  await visit(root)
  return { files, truncated }
}

/** Caminho absoluto (real) de `rel` dentro de `root`, ou null se inválido, inexistente ou fora da raiz. */
export async function resolveDocPath(root: string, rel: string): Promise<string | null> {
  if (typeof rel !== 'string' || !rel.toLowerCase().endsWith('.md')) return null
  if (rel.includes('\\') || isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) return null
  if (rel.split('/').some((seg) => seg === '..' || seg === '' || seg === '.')) return null
  try {
    const realRoot = await fs.realpath(root)
    const real = await fs.realpath(resolve(realRoot, rel))
    return real.startsWith(realRoot + sep) ? real : null
  } catch {
    return null
  }
}
