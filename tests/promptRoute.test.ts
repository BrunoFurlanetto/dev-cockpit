import { promptRoute } from '../src/renderer/src/promptRoute'

const tab = (o: Partial<{ exited: boolean; pending: boolean; ptyId: string; obsidian: 'checking' | 'waiting' }> = {}) => ({
  exited: false,
  pending: false,
  ...o
})

test('aba com terminal recebe colado; aba aguardando Obsidian guarda o prompt (não abre outra sessão)', () => {
  expect(promptRoute(tab({ ptyId: 'p1' }))).toBe('paste')
  expect(promptRoute(tab({ obsidian: 'waiting' }))).toBe('queue')
  expect(promptRoute(tab({ obsidian: 'checking' }))).toBe('queue')
  expect(promptRoute(tab())).toBe('queue') // pty ainda nascendo
})

test('sem aba, aba encerrada ou restaurada pendente → sessão nova', () => {
  expect(promptRoute(undefined)).toBe('new')
  expect(promptRoute(tab({ exited: true, ptyId: 'p1' }))).toBe('new')
  expect(promptRoute(tab({ pending: true }))).toBe('new')
})
