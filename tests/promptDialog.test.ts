import { describe, expect, it } from 'vitest'
import type { VaultNote } from '@shared/ipc'
import { buildPrompt, promptHistoryKey, nextTarget } from '../src/renderer/src/components/PromptDialog'

const note: VaultNote = {
  path: 'docs/plano.md',
  title: 'plano',
  mtime: 0,
  body: '- [ ] fazer x',
  frontmatter: {},
  absPath: 'C:/proj/docs/plano.md',
  bodyLineOffset: 0
}

describe('buildPrompt', () => {
  it('nota do vault cita o vault', () => {
    expect(buildPrompt(note, 'plan', false, false)).toContain('nota [[plano]] do vault')
  })

  it('doc do projeto cita o arquivo do projeto, não o vault', () => {
    const text = buildPrompt(note, 'plan', true, true, 'project')
    expect(text).toContain('arquivo `docs/plano.md` do projeto (C:/proj/docs/plano.md)')
    expect(text).not.toContain('vault')
    expect(text).not.toContain('nota')
  })
})

describe('promptHistoryKey', () => {
  it('vault usa o caminho da nota; projeto usa chave própria pelo caminho absoluto', () => {
    expect(promptHistoryKey(note, 'vault')).toBe('docs/plano.md')
    expect(promptHistoryKey(note, 'project')).toBe('projeto:C:/proj/docs/plano.md')
  })
})

test('escolha da sessão resiste a avisos de estado e volta à primeira ao trocar de projeto', () => {
  expect(nextTarget('new', ['a', 'b'], false)).toBe('new')
  expect(nextTarget('b', ['a', 'b'], false)).toBe('b')
  expect(nextTarget('fechada', ['a'], false)).toBe('a')
  expect(nextTarget('new', ['c'], true)).toBe('c')
  expect(nextTarget('a', [], true)).toBe('new')
})
