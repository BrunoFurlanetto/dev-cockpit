// Atalhos configuráveis: ações, rótulos e combinações padrão (SPEC, Etapa 9).

export type ShortcutAction = 'palette' | 'review' | 'browser' | 'newClaude' | 'nextTab' | 'prevTab' | 'settings'

export type ShortcutMap = Record<ShortcutAction, string>

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  palette: 'Paleta de comandos',
  review: 'Revisão do git',
  browser: 'Janela do navegador',
  newClaude: 'Nova sessão do Claude',
  nextTab: 'Próxima aba',
  prevTab: 'Aba anterior',
  settings: 'Configurações'
}

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  palette: 'Ctrl+K',
  review: 'Ctrl+Shift+G',
  browser: 'Ctrl+Shift+B',
  newClaude: 'Ctrl+Shift+N',
  nextTab: 'Ctrl+Tab',
  prevTab: 'Ctrl+Shift+Tab',
  settings: 'Ctrl+,'
}

export const SHORTCUT_ACTIONS = Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]

/** Combinação válida: modificadores (Ctrl/Shift/Alt) + uma tecla; sem modificador, só F1–F12. */
export function isValidCombo(combo: unknown): combo is string {
  if (typeof combo !== 'string') return false
  const m = combo.match(/^((?:Ctrl\+)?(?:Shift\+)?(?:Alt\+)?)(.+)$/)
  if (!m) return false
  const [, mods, key] = m
  const keyOk = /^([A-Z0-9]|F([1-9]|1[0-2])|Tab|Space|Enter|Left|Right|Up|Down|Home|End|PageUp|PageDown|Insert|Delete|Backspace|[,.;/\\'`[\]=-])$/.test(key)
  if (!keyOk) return false
  if (!mods.includes('Ctrl') && !mods.includes('Alt') && !/^F\d/.test(key)) return false
  return true
}

export function sanitizeShortcuts(input: unknown): ShortcutMap {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<Record<ShortcutAction, unknown>>
  const out = { ...DEFAULT_SHORTCUTS }
  for (const a of SHORTCUT_ACTIONS) if (isValidCombo(raw[a])) out[a] = raw[a] as string
  return out
}

/** "Ctrl+Shift+G" → "Ctrl Shift G" (exibição). */
const ARROWS: Record<string, string> = { Left: '←', Right: '→', Up: '↑', Down: '↓' }

export function formatCombo(combo: string): string {
  return combo
    .split(/\+(?=.)/)
    .map((part) => ARROWS[part] ?? part)
    .join(' ')
}
