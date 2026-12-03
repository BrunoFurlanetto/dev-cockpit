import { finalizeReducer as r, DEFAULT_FINALIZE_MESSAGE, FINALIZE_CLOSE_DELAY_MS } from '../src/renderer/src/finalize'

test('stop após envio inicia fechamento', () => expect(r('sent', { type: 'stop' })).toBe('closing'))

test('approval/notification suspendem', () => {
  expect(r('sent', { type: 'approval' })).toBe('suspended')
  expect(r('closing', { type: 'notification' })).toBe('suspended')
})

test('após suspensão, próximo stop volta a fechar', () => expect(r('suspended', { type: 'stop' })).toBe('closing'))

test('input do usuário cancela fora da suspensão', () => {
  expect(r('sent', { type: 'userInput' })).toBe('cancelled')
  expect(r('closing', { type: 'userInput' })).toBe('cancelled')
})

test('input durante suspensão (respondendo aprovação) não cancela', () => {
  expect(r('suspended', { type: 'userInput' })).toBe('suspended')
})

test('cancelar no toast', () => expect(r('closing', { type: 'cancel' })).toBe('cancelled'))

test('timer conclui', () => expect(r('closing', { type: 'timerElapsed' })).toBe('done'))

test('processo saiu sozinho em qualquer fase ativa → done, sem reabrir', () => {
  for (const p of ['sent', 'suspended', 'closing'] as const) expect(r(p, { type: 'exited' })).toBe('done')
  expect(r('done', { type: 'stop' })).toBe('done')
  expect(r('cancelled', { type: 'stop' })).toBe('cancelled')
  expect(r('idle', { type: 'stop' })).toBe('idle')
})

test('constantes do spec', () => {
  expect(FINALIZE_CLOSE_DELAY_MS).toBe(5000)
  expect(DEFAULT_FINALIZE_MESSAGE).toBe(
    'Finalize esta sessão: registre o que for necessário seguindo o protocolo de fechamento de sessão do projeto. Não inicie nenhuma tarefa nova.'
  )
})

test('isTerminalReport: relatórios automáticos do xterm não contam como digitação', async () => {
  const { isTerminalReport } = await import('../src/renderer/src/finalize')
  for (const r of ['\x1b[I', '\x1b[O', '\x1b[12;40R', '\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b[I\x1b[O']) expect(isTerminalReport(r)).toBe(true)
  for (const r of ['a', '\r', '\x1b[A', '\x03', 'ls\r', '\x1b']) expect(isTerminalReport(r)).toBe(false)
})
