import { existsSync, promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { app } from 'electron'
import type { AgentInfo, AgentModelItem, AgentToolsItem, ToolsPatch } from '@shared/ipc'
import { planModelPatch, type NewestModels } from '@shared/models'
import { parseAgentMeta } from '@shared/agents'
import { applyToolsPatch, decodeUtf8Exact, planToolsPatch } from './agentToolsCore'

/**
 * "Liberar nos agentes": acrescenta mcp__codegraph à linha `tools:` dos
 * agentes que têm lista fechada. Só grava depois da confirmação na tela,
 * só arquivos que a varredura encontrou, e guarda backup em userData (nunca
 * ao lado do arquivo, para não aparecer no git do projeto).
 */

export const GRAPH_TOOL = 'mcp__codegraph'

interface Manifest {
  files: { original: string; backup: string }[]
}

const backupsRoot = (): string => join(app.getPath('userData'), 'agent-backups')

async function agentFiles(cwd: string | null): Promise<{ path: string; scope: 'user' | 'project' }[]> {
  const dirs: [string, 'user' | 'project'][] = [[join(homedir(), '.claude', 'agents'), 'user']]
  if (cwd) dirs.push([join(cwd, '.claude', 'agents'), 'project'])
  const out: { path: string; scope: 'user' | 'project' }[] = []
  for (const [dir, scope] of dirs) {
    let names: string[] = []
    try {
      names = await fs.readdir(dir)
    } catch {
      continue
    }
    for (const n of names) if (n.toLowerCase().endsWith('.md')) out.push({ path: join(dir, n), scope })
  }
  return out
}

/** Agentes do usuário e do projeto para o seletor (o do projeto vence em nome repetido), em ordem alfabética. */
export async function listAgents(cwd: string | null): Promise<AgentInfo[]> {
  const byName = new Map<string, AgentInfo>()
  for (const f of await agentFiles(cwd)) {
    let text: string
    try {
      text = await fs.readFile(f.path, 'utf8')
    } catch {
      continue
    }
    const meta = parseAgentMeta(text, basename(f.path))
    if (meta && (f.scope === 'project' || !byName.has(meta.name))) byName.set(meta.name, { ...meta, scope: f.scope })
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

export async function scanAgents(cwd: string | null): Promise<AgentToolsItem[]> {
  const items: AgentToolsItem[] = []
  for (const f of await agentFiles(cwd)) {
    let text: string | null
    try {
      text = decodeUtf8Exact(await fs.readFile(f.path))
    } catch {
      continue
    }
    // Fora de UTF-8: o cockpit não reescreve (não garantiria os bytes); fica para edição manual.
    const patch: ToolsPatch = text === null ? { kind: 'manual' } : planToolsPatch(text, GRAPH_TOOL)
    if (patch.kind === 'patch' || patch.kind === 'manual') items.push({ ...f, patch })
  }
  return items
}

type LinePatch = { lineIndex: number; before: string; after: string }

/**
 * Grava a troca de uma linha nos arquivos escolhidos (só os que a varredura acha),
 * recalculando o plano na hora e guardando os bytes originais para o "desfazer".
 */
async function applyLinePatches(
  cwd: string | null,
  paths: string[],
  plan: (text: string) => LinePatch | null
): Promise<{ applied: number; skipped: string[] }> {
  const allowed = new Set((await agentFiles(cwd)).map((f) => resolve(f.path)))
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = join(backupsRoot(), stamp)
  const manifest: Manifest = { files: [] }
  const skipped: string[] = []
  for (const p of paths) {
    const abs = resolve(p)
    if (!allowed.has(abs)) {
      skipped.push(p)
      continue
    }
    try {
      const raw = await fs.readFile(abs)
      const text = decodeUtf8Exact(raw)
      // Recalcula na hora: se o arquivo mudou desde a prévia, o patch novo vale (ou nada a fazer).
      const patch = text === null ? null : plan(text)
      if (text === null || !patch) {
        skipped.push(p)
        continue
      }
      if (!manifest.files.length) await fs.mkdir(dir, { recursive: true })
      const backup = join(dir, `${manifest.files.length}.md`)
      await fs.writeFile(backup, raw) // bytes originais, para o desfazer ser exato
      manifest.files.push({ original: abs, backup })
      await fs.writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
      await fs.writeFile(abs, applyToolsPatch(text, { kind: 'patch', ...patch }), 'utf8')
    } catch {
      skipped.push(p)
    }
  }
  return { applied: manifest.files.length, skipped }
}

export function applyAgents(cwd: string | null, paths: string[]): Promise<{ applied: number; skipped: string[] }> {
  return applyLinePatches(cwd, paths, (text) => {
    const patch = planToolsPatch(text, GRAPH_TOOL)
    return patch.kind === 'patch' ? patch : null
  })
}

/** Agentes fixados num Opus/Sonnet antigo (por ID), do usuário e do projeto. */
export async function scanModels(cwd: string | null, newest: NewestModels): Promise<AgentModelItem[]> {
  const items: AgentModelItem[] = []
  for (const f of await agentFiles(cwd)) {
    let text: string | null
    try {
      text = decodeUtf8Exact(await fs.readFile(f.path))
    } catch {
      continue
    }
    if (text === null) continue
    const patch = planModelPatch(text, newest)
    if (!patch) continue
    const name = parseAgentMeta(text, basename(f.path))?.name ?? basename(f.path).replace(/\.md$/i, '')
    items.push({ ...f, name, patch })
  }
  return items.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

/** Troca `model:` pelo alias da família nos agentes escolhidos. */
export function applyModels(cwd: string | null, paths: string[], newest: NewestModels): Promise<{ applied: number; skipped: string[] }> {
  return applyLinePatches(cwd, paths, (text) => {
    const patch = planModelPatch(text, newest)
    return patch?.kind === 'patch' ? patch : null
  })
}

export async function undoAgents(): Promise<{ restored: number }> {
  const root = backupsRoot()
  if (!existsSync(root)) return { restored: 0 }
  const dirs = (await fs.readdir(root)).filter((d) => !d.endsWith('.restored')).sort()
  const last = dirs[dirs.length - 1]
  if (!last) return { restored: 0 }
  const dir = join(root, last)
  let manifest: Manifest
  try {
    manifest = JSON.parse(await fs.readFile(join(dir, 'manifest.json'), 'utf8')) as Manifest
  } catch {
    return { restored: 0 }
  }
  let restored = 0
  for (const f of manifest.files) {
    try {
      await fs.copyFile(f.backup, f.original)
      restored++
    } catch {
      /* arquivo removido depois: segue com os outros */
    }
  }
  await fs.rename(dir, `${dir}.restored`)
  return { restored }
}
