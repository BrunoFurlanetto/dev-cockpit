// Atalhos configuráveis: ações, rótulos e combinações padrão (SPEC, Etapa 9).

export type ShortcutAction = 'palette' | 'review' | 'browser' | 'newClaude' | 'nextTab' | 'prevTab' | 'settings' | 'focus' | 'capture'

export type ShortcutMap = Record<ShortcutAction, string>

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  palette: 'Paleta de comandos',
  review: 'Revisão do git',
  browser: 'Janela do navegador',
  newClaude: 'Nova sessão do Claude',
  nextTab: 'Próxima aba',
  prevTab: 'Aba anterior',
  settings: 'Configurações',
  focus: 'Iniciar / pausar foco',
  capture: 'Captura rápida (global)'
}

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  palette: 'Ctrl+K',
  review: 'Ctrl+Shift+G',
  browser: 'Ctrl+Shift+B',
  newClaude: 'Ctrl+Shift+N',
  nextTab: 'Ctrl+Tab',
  prevTab: 'Ctrl+Shift+Tab',
  settings: 'Ctrl+,',
  focus: 'Ctrl+Shift+P',
  capture: 'Ctrl+Alt+N'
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

/** Ações cujo atalho vale no Windows inteiro, mesmo com o cockpit sem foco. */
export const GLOBAL_ACTIONS: ReadonlySet<ShortcutAction> = new Set<ShortcutAction>(['capture'])

/**
 * Combinação aceitável como atalho global: dois modificadores com uma tecla, ou
 * modificador + F1–F12. Um Ctrl+C global tiraria a tecla dos outros programas.
 */
export function isValidGlobalCombo(combo: unknown): combo is string {
  if (!isValidCombo(combo)) return false
  const mods = (combo.match(/(?:Ctrl|Shift|Alt)\+/g) ?? []).length
  return mods >= 2 || (mods === 1 && /\+F\d+$/.test(combo))
}

export const isValidFor = (action: ShortcutAction, combo: unknown): combo is string =>
  GLOBAL_ACTIONS.has(action) ? isValidGlobalCombo(combo) : isValidCombo(combo)

export function sanitizeShortcuts(input: unknown): ShortcutMap {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<Record<ShortcutAction, unknown>>
  const out = { ...DEFAULT_SHORTCUTS }
  for (const a of SHORTCUT_ACTIONS) if (isValidFor(a, raw[a])) out[a] = raw[a] as string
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
