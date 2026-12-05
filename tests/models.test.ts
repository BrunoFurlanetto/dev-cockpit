import { BASELINE_NEWEST, isOutdated, mergeSeen, parseModel, planModelPatch } from '../src/shared/models'
import { applyToolsPatch } from '../src/main/agentToolsCore'

test('parseModel lê os formatos de ID do Opus e do Sonnet', () => {
  expect(parseModel('claude-opus-4-6')).toEqual({ family: 'opus', major: 4, minor: 6 })
  expect(parseModel('claude-sonnet-4-5-20250929')).toEqual({ family: 'sonnet', major: 4, minor: 5 })
  expect(parseModel('claude-opus-4-20250514')).toEqual({ family: 'opus', major: 4, minor: 0 })
  expect(parseModel('claude-3-5-sonnet-20241022')).toEqual({ family: 'sonnet', major: 3, minor: 5 })
  expect(parseModel('claude-3-opus-20240229')).toEqual({ family: 'opus', major: 3, minor: 0 })
  expect(parseModel('claude-opus-5-5[1m]')).toEqual({ family: 'opus', major: 5, minor: 5 })
  expect(parseModel('claude-opus-5')).toEqual({ family: 'opus', major: 5, minor: 0 })
})

test('aliases, haiku, inherit e lixo não são IDs fixos de Opus/Sonnet', () => {
  for (const v of ['opus', 'sonnet', 'haiku', 'inherit', 'claude-haiku-4-5', 'gpt-4', '']) expect(parseModel(v)).toBeNull()
})

test('mergeSeen guarda só versões mais novas da família', () => {
  const n = mergeSeen(BASELINE_NEWEST, 'claude-opus-6-0')
  expect(n.opus).toEqual([6, 0])
  expect(n.sonnet).toEqual(BASELINE_NEWEST.sonnet)
  expect(mergeSeen(n, 'claude-opus-4-6')).toBe(n) // nada novo: mesma referência
  expect(mergeSeen(n, 'haiku')).toBe(n)
})

test('isOutdated: ID fixo abaixo do mais novo; alias e versão atual não', () => {
  const newest = { opus: [5, 5], sonnet: [5, 5] } as const
  expect(isOutdated('claude-opus-4-6', newest)).toBe(true)
  expect(isOutdated('claude-sonnet-5-4', newest)).toBe(true)
  expect(isOutdated('claude-opus-5-5', newest)).toBe(false)
  expect(isOutdated('opus', newest)).toBe(false)
})

const agent = (model: string, eol = '\n'): string =>
  ['---', 'name: qa', 'description: Testa', `model: ${model}`, 'tools: Read', '---', '', 'Corpo'].join(eol)

test('planModelPatch troca só o valor de model: pelo alias da família', () => {
  const text = agent('claude-sonnet-4-6')
  const p = planModelPatch(text, BASELINE_NEWEST)
  expect(p).toEqual({ kind: 'patch', lineIndex: 3, before: 'model: claude-sonnet-4-6', after: 'model: sonnet', from: 'claude-sonnet-4-6', to: 'sonnet' })
  if (p?.kind !== 'patch') throw new Error('sem patch')
  expect(applyToolsPatch(text, p)).toBe(agent('sonnet'))
})

test('aspas e CRLF preservados; BOM não atrapalha', () => {
  const text = '﻿' + agent('"claude-opus-4-6"', '\r\n')
  const p = planModelPatch(text, BASELINE_NEWEST)
  expect(p).toMatchObject({ kind: 'patch', before: 'model: "claude-opus-4-6"', after: 'model: "opus"', to: 'opus' })
  if (p?.kind !== 'patch') throw new Error('sem patch')
  expect(applyToolsPatch(text, p)).toBe('﻿' + agent('"opus"', '\r\n'))
})

test('comentário na linha fica para edição manual', () => {
  expect(planModelPatch(agent('claude-opus-4-6 # fixo'), BASELINE_NEWEST)).toEqual({ kind: 'manual', from: 'claude-opus-4-6' })
})

test('sem nada a fazer → null (alias, versão atual, sem model:, sem frontmatter)', () => {
  expect(planModelPatch(agent('opus'), BASELINE_NEWEST)).toBeNull()
  expect(planModelPatch(agent('claude-opus-5-5'), BASELINE_NEWEST)).toBeNull()
  expect(planModelPatch('---\nname: qa\n---\n', BASELINE_NEWEST)).toBeNull()
  expect(planModelPatch('# model: claude-opus-4-6', BASELINE_NEWEST)).toBeNull()
})
