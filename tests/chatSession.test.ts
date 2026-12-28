import { expect, test } from 'vitest'
import { chatSessionKey } from '../src/renderer/src/chatSession'

test('ao lado das telas só entram conversas do Claude', () => {
  const s = (key: number, kind: string, exited = false): { key: number; kind: string; exited: boolean } => ({ key, kind, exited })
  expect(chatSessionKey([s(1, 'claude'), s(2, 'claude'), s(3, 'shell')], 1)).toBe(1)
  expect(chatSessionKey([s(1, 'claude'), s(2, 'claude'), s(3, 'command')], 3)).toBe(2)
  expect(chatSessionKey([s(1, 'claude'), s(2, 'claude', true), s(3, 'shell')], 3)).toBe(1)
  expect(chatSessionKey([s(3, 'shell')], 3)).toBe(-1)
})
