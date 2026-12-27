import { expect, test } from 'vitest'
import { newProjectPrompt, RESUME_PROJECT_PROMPT } from '../src/renderer/src/sddPrompts'

test('começar e retomar a entrevista pedem o rascunho a cada fase aprovada', () => {
  for (const p of [newProjectPrompt('loja'), RESUME_PROJECT_PROMPT]) {
    expect(p).toContain('A cada fase que eu aprovar')
    expect(p).toContain('rascunho-planejamento.md')
    expect(p).toContain('fase_concluida')
  }
})
