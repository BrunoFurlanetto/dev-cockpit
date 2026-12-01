import type { ShortcutAction, ShortcutMap } from '@shared/shortcuts'

/** Enquanto um campo de atalho está capturando teclas, os atalhos globais ficam desligados. */
export const shortcutCapture = { active: false }

const CODE_KEYS: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Semicolon: ';',
  Slash: '/',
  Backslash: '\\',
  Quote: "'",
  Backquote: '`',
  BracketLeft: '[',
  BracketRight: ']',
  Equal: '=',
  Minus: '-',
  Tab: 'Tab',
  Space: 'Space',
  Enter: 'Enter',
  NumpadEnter: 'Enter'
}

/** Tecla física → nome usado nas combinações (independe do layout com Shift). */
function keyName(e: KeyboardEvent): string | null {
  const c = e.code
  if (/^Key[A-Z]$/.test(c)) return c.slice(3)
  if (/^Digit\d$/.test(c)) return c.slice(5)
  if (/^Numpad\d$/.test(c)) return c.slice(6)
  if (/^F([1-9]|1[0-2])$/.test(c)) return c
  return CODE_KEYS[c] ?? null
}

/** Evento de teclado → "Ctrl+Shift+K", ou null se for só modificador. */
export function eventToCombo(e: KeyboardEvent): string | null {
  const key = keyName(e)
  if (!key) return null
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.altKey ? 'Alt+' : ''}${key}`
}

/** Ação correspondente ao evento, se houver. */
export function matchShortcut(e: KeyboardEvent, map: ShortcutMap): ShortcutAction | null {
  const combo = eventToCombo(e)
  if (!combo) return null
  const hit = (Object.entries(map) as [ShortcutAction, string][]).find(([, c]) => c === combo)
  return hit ? hit[0] : null
}
