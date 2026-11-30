import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { CommandId, ProjectCommand, ProjectCommands } from '@shared/ipc'
import { findComposeFile } from './projects'
import { getCustomCommands, setCustomCommands } from './state'

/**
 * Detecta comandos de um projeto (manage.py, package.json, Makefile, compose)
 * e resolve ids em comandos reais. O renderer só conhece os ids.
 */

const MANAGE_COMMANDS = ['runserver', 'test', 'migrate', 'makemigrations', 'shell']
const MAX_SCRIPTS = 20
const MAX_MAKE_TARGETS = 15
const SAFE_NAME = /^[A-Za-z0-9_.:@/-]+$/

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

async function readText(p: string, max = 256 * 1024): Promise<string | null> {
  try {
    const buf = await fs.readFile(p)
    return buf.subarray(0, max).toString('utf8')
  } catch {
    return null
  }
}

/** Python do venv do projeto, se houver; senão `python` do PATH. */
async function pythonFor(projectPath: string): Promise<string> {
  for (const dir of ['.venv', 'venv', 'env']) {
    const rel = join(dir, 'Scripts', 'python.exe')
    if (await exists(join(projectPath, rel))) return `& '.\\${rel}'`
  }
  return 'python'
}

async function packageRunner(projectPath: string): Promise<(script: string) => string> {
  if (await exists(join(projectPath, 'pnpm-lock.yaml'))) return (s) => `pnpm run ${s}`
  if (await exists(join(projectPath, 'yarn.lock'))) return (s) => `yarn ${s}`
  if ((await exists(join(projectPath, 'bun.lockb'))) || (await exists(join(projectPath, 'bun.lock')))) return (s) => `bun run ${s}`
  return (s) => `npm run ${s}`
}

function makeTargets(makefile: string): string[] {
  const targets: string[] = []
  for (const line of makefile.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_.-]+)\s*:(?!=)/)
    if (!m) continue
    const t = m[1]
    if (t.startsWith('.') || t.includes('%') || targets.includes(t)) continue
    targets.push(t)
    if (targets.length >= MAX_MAKE_TARGETS) break
  }
  return targets
}

async function detect(projectId: string, projectPath: string): Promise<ProjectCommands> {
  const commands: ProjectCommand[] = []
  const detected: string[] = []

  if (await exists(join(projectPath, 'manage.py'))) {
    detected.push('manage.py')
    const py = await pythonFor(projectPath)
    for (const c of MANAGE_COMMANDS) {
      commands.push({ id: `manage:${c}`, label: c, source: 'manage', command: `${py} manage.py ${c}` })
    }
  }

  const pkgText = await readText(join(projectPath, 'package.json'))
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText) as { scripts?: Record<string, string> }
      const names = Object.keys(pkg.scripts ?? {}).filter((n) => SAFE_NAME.test(n)).slice(0, MAX_SCRIPTS)
      if (names.length) {
        detected.push('package.json')
        const run = await packageRunner(projectPath)
        for (const n of names) commands.push({ id: `npm:${n}`, label: n, source: 'npm', command: run(n) })
      }
    } catch {
      /* package.json inválido */
    }
  }

  const makefile = (await readText(join(projectPath, 'Makefile'))) ?? (await readText(join(projectPath, 'makefile')))
  if (makefile) {
    const targets = makeTargets(makefile)
    if (targets.length) {
      detected.push('Makefile')
      for (const t of targets) commands.push({ id: `make:${t}`, label: t, source: 'make', command: `make ${t}` })
    }
  }

  const compose = await findComposeFile(projectPath)
  if (compose) {
    detected.push(compose)
    commands.push({ id: 'compose:up', label: 'compose up', source: 'compose', command: 'docker compose up -d' })
    commands.push({ id: 'compose:down', label: 'compose down', source: 'compose', command: 'docker compose down' })
  }

  for (const c of getCustomCommands(projectId)) {
    commands.push({ id: `custom:${c.id}`, label: c.label, source: 'custom', command: c.command })
  }

  // Nomes repetidos entre origens (ex.: `test` no manage.py e no Makefile):
  // o primeiro fica como está, os demais ganham o prefixo da origem.
  const seen = new Set<string>()
  for (const c of commands) {
    if (seen.has(c.label) && (c.source === 'npm' || c.source === 'make')) c.label = `${c.source} ${c.label}`
    seen.add(c.label)
  }

  return { commands, detected }
}

export function listCommands(projectId: string, projectPath: string): Promise<ProjectCommands> {
  return detect(projectId, projectPath)
}

/** Resolve um id em comando real, só entre os comandos conhecidos do projeto. */
export async function resolveCommand(
  projectId: string,
  projectPath: string,
  id: CommandId
): Promise<{ command: string; title: string } | null> {
  const { commands } = await detect(projectId, projectPath)
  const c = commands.find((x) => x.id === id)
  return c ? { command: c.command, title: c.label } : null
}

export async function addCustomCommand(
  projectId: string,
  projectPath: string,
  label: string,
  command: string
): Promise<ProjectCommands> {
  const l = String(label ?? '').trim().slice(0, 40)
  const c = String(command ?? '').trim().slice(0, 1000)
  if (!l || !c) throw new Error('Informe nome e comando')
  if (/[\r\n]/.test(c)) throw new Error('O comando deve ter uma linha só')
  const list = getCustomCommands(projectId)
  list.push({ id: randomUUID(), label: l, command: c })
  setCustomCommands(projectId, list)
  return detect(projectId, projectPath)
}

export async function removeCustomCommand(projectId: string, projectPath: string, id: CommandId): Promise<ProjectCommands> {
  const raw = String(id ?? '').replace(/^custom:/, '')
  setCustomCommands(
    projectId,
    getCustomCommands(projectId).filter((c) => c.id !== raw)
  )
  return detect(projectId, projectPath)
}
