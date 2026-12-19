import { isValidCombo, isValidGlobalCombo, sanitizeShortcuts, formatCombo, DEFAULT_SHORTCUTS } from '@shared/shortcuts'
import { eventToCombo, isModifierOnly } from '../src/renderer/src/shortcuts'

const ev = (code: string, mods: Partial<KeyboardEvent> = {}): KeyboardEvent =>
  ({ code, key: code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods }) as KeyboardEvent

test('aceita setas e teclas de navegação com modificador', () => {
  for (const k of ['Left', 'Right', 'Up', 'Down', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete', 'Backspace'])
    expect(isValidCombo(`Alt+${k}`)).toBe(true)
  expect(isValidCombo('Left')).toBe(false)
})

test('Alt+Right sobrevive ao sanitize (reload da config)', () => {
  expect(sanitizeShortcuts({ ...DEFAULT_SHORTCUTS, nextTab: 'Alt+Right' }).nextTab).toBe('Alt+Right')
})

test('eventToCombo reconhece setas', () => {
  expect(eventToCombo(ev('ArrowRight', { altKey: true }))).toBe('Alt+Right')
  expect(eventToCombo(ev('ArrowLeft', { altKey: true }))).toBe('Alt+Left')
})

test('formatCombo mostra setas', () => {
  expect(formatCombo('Alt+Left')).toBe('Alt ←')
})

test('isModifierOnly', () => {
  expect(isModifierOnly({ key: 'Alt' } as KeyboardEvent)).toBe(true)
  expect(isModifierOnly({ key: 'ArrowLeft' } as KeyboardEvent)).toBe(false)
})

test('atalho global exige dois modificadores ou modificador + F1–F12', () => {
  for (const ok of ['Ctrl+Alt+N', 'Ctrl+Shift+Space', 'Alt+F2']) expect(isValidGlobalCombo(ok)).toBe(true)
  for (const bad of ['Ctrl+C', 'F5', 'Alt+Tab', 'N']) expect(isValidGlobalCombo(bad)).toBe(false)
  expect(sanitizeShortcuts({ capture: 'Ctrl+C' }).capture).toBe(DEFAULT_SHORTCUTS.capture)
})
