import { expect, test } from 'vitest'
import { closeFeaturePrompt, newProjectPrompt, RESUME_PROJECT_PROMPT } from '../src/renderer/src/sddPrompts'

test('começar e retomar a entrevista pedem o rascunho a cada fase aprovada', () => {
  for (const p of [newProjectPrompt('loja'), RESUME_PROJECT_PROMPT]) {
    expect(p).toContain('A cada fase que eu aprovar')
    expect(p).toContain('rascunho-planejamento.md')
    expect(p).toContain('fase_concluida')
  }
})

test('encerrar confere o merge antes e arquiva só depois das notas', () => {
  const p = closeFeaturePrompt('Dev projects/loja/features/cupom/cupom.md')
  const order = ['confirme no repositório', 'memory.md', 'modules/', 'session-log.md', 'status arquivado', 'index.md'].map((x) => p.indexOf(x))
  expect(order.every((n, i) => n > (order[i - 1] ?? -1))).toBe(true)
  expect(p).toContain('Não altere código')
})
