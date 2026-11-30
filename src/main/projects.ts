import { promises as fs } from 'node:fs'
import { join, resolve, sep, isAbsolute } from 'node:path'
import type { ProjectInfo } from '@shared/ipc'

const IGNORED_DIRS = new Set(['node_modules', '__pycache__', '$RECYCLE.BIN'])
const MAX_TAGS = 4

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

async function readText(p: string, maxBytes = 64 * 1024): Promise<string | null> {
  try {
    const fh = await fs.open(p, 'r')
    try {
      const buf = Buffer.alloc(maxBytes)
      const { bytesRead } = await fh.read(buf, 0, maxBytes, 0)
      return buf.subarray(0, bytesRead).toString('utf8')
    } finally {
      await fh.close()
    }
  } catch {
    return null
  }
}

function initialsOf(name: string): string {
  const parts = name.split(/[-_.\s]+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return name.slice(0, 2).toUpperCase()
}

function clip(text: string, max = 110): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

/** Primeira linha "de conteúdo" do README: ignora títulos, badges, HTML e linhas vazias. */
function descriptionFromReadme(readme: string): string {
  for (const raw of readme.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('#')) continue
    if (line.startsWith('<') || line.startsWith('![') || line.startsWith('[![')) continue
    if (/^[-=*_]{3,}$/.test(line)) continue
    if (line.startsWith('```')) break
    const text = line.replace(/<[^>]*>/g, '').replace(/[*_`>]/g, '').trim()
    if (text) return clip(text)
  }
  // Sem parágrafo: usa o primeiro título, se houver.
  const heading = readme.match(/^#+\s+(.+)$/m)
  return heading ? clip(heading[1]) : ''
}

function descriptionFromPyproject(text: string): string {
  const m = text.match(/^\s*description\s*=\s*["'](.+?)["']\s*$/m)
  return m ? clip(m[1]) : ''
}

async function readGitBranch(projectPath: string): Promise<string | null> {
  let gitDir = join(projectPath, '.git')
  try {
    const stat = await fs.stat(gitDir)
    if (stat.isFile()) {
      // Worktree/submódulo: ".git" é um arquivo "gitdir: <caminho>".
      const content = (await readText(gitDir, 4096)) ?? ''
      const m = content.match(/^gitdir:\s*(.+)$/m)
      if (!m) return null
      const target = m[1].trim()
      gitDir = isAbsolute(target) ? target : resolve(projectPath, target)
    }
  } catch {
    return null
  }
  const head = (await readText(join(gitDir, 'HEAD'), 4096))?.trim()
  if (!head) return null
  const ref = head.match(/^ref:\s*refs\/heads\/(.+)$/)
  if (ref) return ref[1]
  return /^[0-9a-f]{7,}$/i.test(head) ? head.slice(0, 7) : null
}

export const COMPOSE_FILES = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']

export async function findComposeFile(projectPath: string): Promise<string | null> {
  for (const f of COMPOSE_FILES) if (await exists(join(projectPath, f))) return f
  return null
}

/**
 * Nome do projeto compose: `name:` no topo do arquivo ou, na falta dele, o nome
 * da pasta normalizado como o Compose v2 faz (minúsculas, só [a-z0-9_-]).
 */
export async function composeProjectName(projectPath: string, folderName: string, composeFile: string | null): Promise<string> {
  if (composeFile) {
    const text = await readText(join(projectPath, composeFile), 32 * 1024)
    const m = text?.match(/^name:\s*["']?([A-Za-z0-9_.-]+)["']?\s*(?:#.*)?$/m)
    if (m) return m[1].toLowerCase()
  }
  return folderName.toLowerCase().replace(/[^a-z0-9_-]/g, '')
}

async function detect(projectPath: string): Promise<{ description: string; tags: string[]; composeFile: string | null }> {
  const tags: string[] = []
  const add = (t: string): void => {
    if (!tags.includes(t)) tags.push(t)
  }
  let description = ''

  const pkgText = await readText(join(projectPath, 'package.json'))
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText) as {
        description?: string
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
      }
      if (pkg.description) description = clip(pkg.description)
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      if (deps['next']) add('Next.js')
      else if (deps['react']) add('React')
      if (deps['vue']) add('Vue')
      if (deps['electron']) add('Electron')
      if (deps['typescript']) add('TypeScript')
      if (!tags.length) add('Node')
    } catch {
      add('Node')
    }
  }

  if (await exists(join(projectPath, 'manage.py'))) add('Django')

  const pyproject = await readText(join(projectPath, 'pyproject.toml'))
  if (pyproject) {
    if (!description) description = descriptionFromPyproject(pyproject)
    add('Python')
  } else if (
    (await exists(join(projectPath, 'requirements.txt'))) ||
    (await exists(join(projectPath, 'setup.py')))
  ) {
    add('Python')
  }

  if (await exists(join(projectPath, 'Cargo.toml'))) add('Rust')
  if (await exists(join(projectPath, 'go.mod'))) add('Go')

  const composeFile = await findComposeFile(projectPath)
  if (composeFile || (await exists(join(projectPath, 'Dockerfile')))) add('Docker')
  if (await exists(join(projectPath, 'fly.toml'))) add('Fly.io')

  if (!description) {
    for (const f of ['README.md', 'readme.md', 'README.MD', 'README', 'README.txt']) {
      const readme = await readText(join(projectPath, f), 16 * 1024)
      if (readme) {
        description = descriptionFromReadme(readme)
        break
      }
    }
  }

  return { description, tags: tags.slice(0, MAX_TAGS), composeFile }
}

export async function listProjects(projectsDir: string): Promise<ProjectInfo[]> {
  if (!projectsDir) return []
  let entries: import('node:fs').Dirent[]
  try {
    entries = await fs.readdir(projectsDir, { withFileTypes: true })
  } catch {
    return []
  }

  const dirs = entries.filter(
    (e) => e.isDirectory() && !e.name.startsWith('.') && !IGNORED_DIRS.has(e.name)
  )

  const projects = await Promise.all(
    dirs.map(async (d): Promise<ProjectInfo> => {
      const path = join(projectsDir, d.name)
      const [{ description, tags, composeFile }, branch, stat] = await Promise.all([
        detect(path),
        readGitBranch(path),
        fs.stat(path).catch(() => null)
      ])
      return {
        id: d.name,
        name: d.name,
        path,
        initials: initialsOf(d.name),
        description,
        tags,
        branch,
        composeFile,
        modifiedAt: stat?.mtimeMs ?? 0
      }
    })
  )

  return projects.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

/**
 * Resolve o caminho de um projeto a partir do id, garantindo que ele fique
 * dentro da pasta de projetos (sem "..", sem separadores).
 */
export function resolveProjectPath(projectsDir: string, projectId: string): string | null {
  if (!projectsDir || !projectId || /[\\/]/.test(projectId) || projectId === '..' || projectId === '.') {
    return null
  }
  const root = resolve(projectsDir)
  const full = resolve(root, projectId)
  return full.startsWith(root + sep) ? full : null
}
