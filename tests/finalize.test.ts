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

const key = (k: string, mods: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({
  key: k,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods
})

test('isUserKeystroke: tecla de verdade cancela; modificador sozinho e copiar seleção não', async () => {
  const { isUserKeystroke } = await import('../src/renderer/src/finalize')
  expect(isUserKeystroke(key('a'), false)).toBe(true)
  expect(isUserKeystroke(key('Enter', { shiftKey: true }), false)).toBe(true)
  expect(isUserKeystroke(key('c', { ctrlKey: true }), false)).toBe(true) // Ctrl+C sem seleção interrompe o Claude
  expect(isUserKeystroke(key('v', { ctrlKey: true }), false)).toBe(true)
  for (const m of ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph']) expect(isUserKeystroke(key(m), false)).toBe(false)
  expect(isUserKeystroke(key('c', { ctrlKey: true }), true)).toBe(false) // copiar
  expect(isUserKeystroke(key('C', { ctrlKey: true, shiftKey: true }), false)).toBe(false) // Ctrl+Shift+C copia
})

test('runFinalizeExit: /exit e Enter separados; depois do prazo encerra e fecha sem esperar o evento de saída', async () => {
  const { runFinalizeExit, FINALIZE_CLOSE_DELAY_MS: close } = await import('../src/renderer/src/finalize')
  const log: string[] = []
  const timers: { ms: number; fn: () => void }[] = []
  runFinalizeExit({
    write: (d) => log.push(`write:${JSON.stringify(d)}`),
    kill: () => log.push('kill'),
    close: () => log.push('close'),
    schedule: (fn, ms) => timers.push({ fn, ms })
  })
  expect(log).toEqual(['write:"/exit"']) // sem "\r" junto: o Claude trataria como colagem
  timers.sort((a, b) => a.ms - b.ms).forEach((t) => t.fn())
  expect(timers.map((t) => t.ms)).toEqual([250, close])
  expect(log).toEqual(['write:"/exit"', 'write:' + JSON.stringify(String.fromCharCode(13)), 'kill', 'close'])
})
