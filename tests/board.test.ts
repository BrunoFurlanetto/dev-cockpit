import { describe, expect, test } from 'vitest'
import { answerOutput, choiceText, cleanAnswers, cleanLog, DONT_KNOW, logEntry, openPhase, parseQuestions, phaseItems, viewOption, viewQuestion, type AskQuestion } from '../src/shared/board'
import { FIRST_FEATURE_PROMPT, PLAN_FEATURE_PROMPT, newProjectPrompt, RESUME_FEATURE_PROMPT, RESUME_PROJECT_PROMPT } from '../src/renderer/src/sddPrompts'

const q = (over: Partial<AskQuestion> = {}): AskQuestion => ({
  question: '[2/6] De onde sai a etapa?',
  header: 'Origem',
  options: [{ label: 'Vault + GitHub (Recomendada)', description: '' }, { label: 'Só Vault', description: '' }],
  multi: false,
  ...over
})
const approval = q({ question: '[2/6] Resumo da fase 2:\n- Etapas: cinco\n\nAprova?', header: 'Aprovar fase', options: [{ label: 'Aprovar', description: '' }, { label: 'Ajustar', description: '' }] })

describe('perguntas do Claude', () => {
  test('lê o formato da ferramenta e recusa o que não conhece', () => {
    const input = { questions: [{ question: 'A?', header: 'H', options: [{ label: 'x', description: 'd' }], multiSelect: true }] }
    expect(parseQuestions(input)).toEqual([{ question: 'A?', header: 'H', options: [{ label: 'x', description: 'd' }], multi: true }])
    for (const bad of [null, {}, { questions: [] }, { questions: [{ question: 'A?' }] }, { questions: [null] }]) expect(parseQuestions(bad)).toBeNull()
  })
  test('tira a marca da fase do texto mostrado', () => {
    expect(viewQuestion(q())).toEqual({ phase: 1, title: 'De onde sai a etapa?', detail: '', approval: false })
    expect(viewQuestion(q({ question: 'Sem marca' })).phase).toBeNull()
    expect(viewQuestion(q({ question: '[0/6] x' })).phase).toBeNull()
  })
  test('o resumo da fase vira texto, não título', () => {
    const v = viewQuestion(approval)
    expect(v.approval).toBe(true)
    expect(v.detail).toContain('- Etapas: cinco')
  })
  test('separa a recomendação do rótulo', () => {
    expect(viewOption(q().options[0])).toEqual({ label: 'Vault + GitHub', recommended: true })
    expect(viewOption(q().options[1]).recommended).toBe(false)
  })
})

describe('respostas', () => {
  test('texto escrito substitui a opção e, em múltipla escolha, soma', () => {
    expect(choiceText(q(), { picked: ['Só Vault'], text: ' outra ' })).toBe('outra')
    expect(choiceText(q({ multi: true }), { picked: ['a', 'b'], text: 'c' })).toBe('a, b, c')
    expect(choiceText(q(), { picked: [], text: '  ' })).toBe('')
  })
  test('só passa resposta de pergunta feita, com todas preenchidas', () => {
    const qs = [q({ question: 'A' }), q({ question: 'B' })]
    expect(cleanAnswers(qs, { A: '1', B: '2', C: '3' })).toEqual({ A: '1', B: '2' })
    expect(cleanAnswers(qs, { A: '1', B: ' ' })).toBeNull()
    expect(cleanAnswers(qs, 'x')).toBeNull()
  })
  test('devolve as perguntas originais junto com as respostas', () => {
    expect(answerOutput({ questions: [1] }, { A: '1' })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { questions: [1], answers: { A: '1' } } }
    })
  })
  test('registro inválido vindo da tela é descartado', () => {
    expect(cleanLog([{ phase: 1, label: 'a', text: 'b' }, { phase: -1 }, null, { phase: 'x' }])).toEqual([{ phase: 1, label: 'a', text: 'b' }])
    expect(cleanLog('x')).toEqual([])
  })
})

describe('fases do quadro', () => {
  test('só o "Aprovar" fecha a fase; ajuste escrito não', () => {
    expect(logEntry(approval, 'Aprovar', 0)).toMatchObject({ phase: 1, approved: true })
    expect(logEntry(approval, 'Troque a etapa 2', 0).approved).toBeUndefined()
    expect(logEntry(q(), 'Aprovar', 0).approved).toBeUndefined()
  })
  test('pergunta sem marca entra na fase aberta', () => {
    expect(logEntry(q({ question: 'x' }), 'Vault + GitHub (Recomendada)', 3)).toEqual({ phase: 3, label: 'Origem', text: 'Vault + GitHub' })
  })
  test('"Não sei" aparece curto no cartão', () => {
    expect(logEntry(q(), DONT_KNOW, 0).text).toBe('Não sei (pedi uma recomendação)')
  })
  test('a fase avança com o ok, antes mesmo de o rascunho ser gravado', () => {
    const ok = logEntry(approval, 'Aprovar', 0)
    expect(openPhase(1, [ok], 6)).toBe(2)
    expect(openPhase(4, [ok], 6)).toBe(4)
    expect(openPhase(0, [], 6)).toBe(0)
    expect(openPhase(0, [{ ...ok, phase: 5 }], 6)).toBe(5)
  })
  test('pergunta refeita fica com a última resposta e o ok não vira cartão', () => {
    const log = [logEntry(q(), 'Só Vault', 0), logEntry(q(), 'Só GitHub', 0), logEntry(approval, 'Aprovar', 0)]
    expect(phaseItems(log, 1)).toEqual([{ label: 'Origem', text: 'Só GitHub' }])
    expect(phaseItems(log, 0)).toEqual([])
  })
})

test('todas as entrevistas pedem as perguntas pela ferramenta', () => {
  for (const p of [newProjectPrompt('loja'), RESUME_PROJECT_PROMPT, PLAN_FEATURE_PROMPT, FIRST_FEATURE_PROMPT, RESUME_FEATURE_PROMPT]) {
    expect(p).toContain('AskUserQuestion')
    expect(p).toContain('Aprovar fase')
  }
  expect(PLAN_FEATURE_PROMPT).toContain('Aprovar uma seção não aprova a spec')
  expect(PLAN_FEATURE_PROMPT).toContain('[2/9]')
})
