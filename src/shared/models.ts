// Aviso de modelo antigo nos agentes: só Opus e Sonnet fixados por ID.
// A troca é sempre para o alias da família, que o Claude Code resolve para o mais novo.

export type ModelFamily = 'opus' | 'sonnet'

export interface ParsedModel {
  family: ModelFamily
  major: number
  minor: number
}

/** Versão [major, minor] mais nova conhecida de cada família. */
export type NewestModels = Record<ModelFamily, readonly [number, number]>

/**
 * Ponto de partida até o cockpit observar modelos nas sessões (hooks SessionStart e
 * PostModelSwitch). Atualizar a cada lançamento é opcional: a observação cobre o resto.
 */
export const BASELINE_NEWEST: NewestModels = { opus: [5, 5], sonnet: [5, 5] }

/** ID fixo de Opus/Sonnet → família e versão. Alias, Haiku e outros → null. */
export function parseModel(value: string): ParsedModel | null {
  const v = value.trim().replace(/\[[^\]]*\]$/, '').toLowerCase()
  // Atual: claude-opus-4-6, claude-opus-4-20250514, claude-sonnet-4-5-20250929, claude-opus-5
  let m = v.match(/^claude-(opus|sonnet)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/)
  if (m) return { family: m[1] as ModelFamily, major: Number(m[2]), minor: Number(m[3] ?? 0) }
  // Antigo: claude-3-5-sonnet-20241022, claude-3-opus-20240229
  m = v.match(/^claude-(\d{1,2})(?:-(\d{1,2}))?-(opus|sonnet)(?:-\d{8})?$/)
  if (m) return { family: m[3] as ModelFamily, major: Number(m[1]), minor: Number(m[2] ?? 0) }
  return null
}

const older = (a: readonly [number, number], b: readonly [number, number]): boolean => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])

/** Registra um modelo visto numa sessão; devolve o mesmo objeto se não houver novidade. */
export function mergeSeen(newest: NewestModels, modelId: string): NewestModels {
  const p = parseModel(modelId)
  if (!p || !older(newest[p.family], [p.major, p.minor])) return newest
  return { ...newest, [p.family]: [p.major, p.minor] }
}

export function isOutdated(model: string, newest: NewestModels): boolean {
  const p = parseModel(model)
  return Boolean(p && older([p.major, p.minor], newest[p.family]))
}

export type ModelPatch =
  | { kind: 'patch'; lineIndex: number; before: string; after: string; from: string; to: ModelFamily }
  /** Formato que não dá para editar com segurança (ex.: comentário na linha). */
  | { kind: 'manual'; from: string }

/** Plano para trocar `model:` do frontmatter pelo alias; null = nada a fazer. */
export function planModelPatch(fileText: string, newest: NewestModels): ModelPatch | null {
  const text = fileText.startsWith('﻿') ? fileText.slice(1) : fileText
  const lines = text.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return null
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
  for (let i = 1; i < end; i++) {
    const m = lines[i].match(/^(model\s*:\s*)(.*?)\s*$/)
    if (!m) continue
    const raw = m[2]
    const q = raw.match(/^(['"])(.*)\1$/)
    const hasComment = !q && /\s#/.test(raw)
    const from = hasComment ? raw.replace(/\s#.*$/, '').trim() : (q ? q[2] : raw).trim()
    if (!isOutdated(from, newest)) return null
    if (hasComment) return { kind: 'manual', from }
    const to = parseModel(from)!.family
    return { kind: 'patch', lineIndex: i, before: lines[i], after: `${m[1]}${q ? `${q[1]}${to}${q[1]}` : to}`, from, to }
  }
  return null
}
