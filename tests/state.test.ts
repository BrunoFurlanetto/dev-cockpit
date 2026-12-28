vi.mock('electron-store', () => ({ default: class {} }))
import { isPromptHistoryKey, sanitizeLayout, sanitizeSession } from '../src/main/state'

const SID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'

test('aba do Claude guarda o agente da sessão ao salvar', () => {
  const s = sanitizeSession({
    openTabs: ['proj'],
    active: 'proj',
    terminals: { proj: [{ kind: 'claude', sessionId: SID, hadPrompt: true, agent: 'lucas-mendes-dev' }] },
    currentTerminal: { proj: 0 }
  })
  expect(s?.terminals.proj[0]).toEqual({ kind: 'claude', sessionId: SID, hadPrompt: true, agent: 'lucas-mendes-dev' })
})

test('agente com nome inválido é descartado; shell nunca tem agente', () => {
  const s = sanitizeSession({
    openTabs: ['proj'],
    active: 'proj',
    terminals: { proj: [{ kind: 'claude', sessionId: SID, agent: "x'; rm" }, { kind: 'shell', agent: 'qa' }] },
    currentTerminal: {}
  })
  expect(s?.terminals.proj).toEqual([{ kind: 'claude', sessionId: SID, hadPrompt: false }, { kind: 'shell' }])
})

test('entrevista do quadro volta como quadro; valor desconhecido é descartado', () => {
  const saved = (board: unknown): unknown => sanitizeSession({ openTabs: ['proj'], active: 'proj', terminals: { proj: [{ kind: 'claude', sessionId: SID, hadPrompt: true, board }] }, currentTerminal: {} })?.terminals.proj[0]
  expect(saved('feature')).toMatchObject({ board: 'feature' })
  expect(saved('x')).not.toHaveProperty('board')
})

describe('sanitizeLayout', () => {
  it('mantém vaultMode válido', () => {
    expect(sanitizeLayout({ vaultMode: 'project' }).vaultMode).toBe('project')
    expect(sanitizeLayout({ vaultMode: 'vault' }).vaultMode).toBe('vault')
  })

  it('guarda "em andamento" escondido só quando é true', () => {
    expect(sanitizeLayout({ featuresProgressHidden: true }).featuresProgressHidden).toBe(true)
    expect('featuresProgressHidden' in sanitizeLayout({ featuresProgressHidden: 'sim' })).toBe(false)
    expect('featuresProgressHidden' in sanitizeLayout({})).toBe(false)
  })

  it('descarta vaultMode inválido', () => {
    expect('vaultMode' in sanitizeLayout({ vaultMode: 'x' })).toBe(false)
  })
})

describe('isPromptHistoryKey', () => {
  it('aceita .md em qualquer caixa', () => {
    expect(isPromptHistoryKey('docs/a.md')).toBe(true)
    expect(isPromptHistoryKey('projeto:C:/p/README.MD')).toBe(true)
  })

  it('rejeita o resto', () => {
    expect(isPromptHistoryKey('a.txt')).toBe(false)
    expect(isPromptHistoryKey(42)).toBe(false)
    expect(isPromptHistoryKey('x'.repeat(1030) + '.md')).toBe(false)
  })
})
