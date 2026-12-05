vi.mock('electron-store', () => ({ default: class {} }))
import { sanitizeSession } from '../src/main/state'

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
