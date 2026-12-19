import Store from 'electron-store'
import type { AppConfig } from '@shared/ipc'
import { DEFAULT_SHORTCUTS, sanitizeShortcuts } from '@shared/shortcuts'
import { DEFAULT_FINALIZE_MESSAGE } from '@shared/finalize'
import { DEFAULT_POMODORO, sanitizePomodoroConfig } from '@shared/pomodoro'
import { DEFAULT_DAILY_DIR, sanitizeDailyDir } from '@shared/dailySummary'

const DEFAULTS: AppConfig = {
  projectsDir: '',
  vaultDir: '',
  claudeCommand: 'claude',
  accent: '#5EE1F0',
  notifications: false,
  cdpEnabled: false,
  cdpPort: 9333,
  extensions: [],
  terminalFontFamily: '',
  terminalFontSize: 13,
  shortcuts: DEFAULT_SHORTCUTS,
  finalizeMessage: DEFAULT_FINALIZE_MESSAGE,
  autoOpenObsidian: true,
  openLinksInCockpit: true,
  pomodoro: DEFAULT_POMODORO,
  quickCapture: true,
  dailyDir: DEFAULT_DAILY_DIR
}

const ACCENTS = ['#5EE1F0', '#8B9CFF', '#4ADE80', '#F5B547']

// Criado sob demanda: o caminho de userData pode ser ajustado antes do primeiro uso.
let storeInstance: Store<{ config: AppConfig }> | null = null
function store(): Store<{ config: AppConfig }> {
  storeInstance ??= new Store<{ config: AppConfig }>({ name: 'config', defaults: { config: DEFAULTS } })
  return storeInstance
}

export function getConfig(): AppConfig {
  const c = { ...DEFAULTS, ...store().get('config') }
  return { ...c, shortcuts: sanitizeShortcuts(c.shortcuts), pomodoro: sanitizePomodoroConfig(c.pomodoro) }
}

/** Configurado = pasta de projetos definida (primeira execução concluída). */
export function isConfigured(): boolean {
  return getConfig().projectsDir.trim() !== ''
}

export function setConfig(input: AppConfig): AppConfig {
  const next: AppConfig = {
    projectsDir: String(input.projectsDir ?? '').trim(),
    vaultDir: String(input.vaultDir ?? '').trim(),
    claudeCommand: String(input.claudeCommand ?? '').trim() || DEFAULTS.claudeCommand,
    accent: ACCENTS.includes(input.accent) ? input.accent : DEFAULTS.accent,
    notifications: Boolean(input.notifications),
    cdpEnabled: Boolean(input.cdpEnabled),
    cdpPort: Number.isInteger(Number(input.cdpPort)) && Number(input.cdpPort) >= 1024 && Number(input.cdpPort) <= 65535 ? Number(input.cdpPort) : DEFAULTS.cdpPort,
    extensions: Array.isArray(input.extensions)
      ? [...new Set(input.extensions.filter((p): p is string => typeof p === 'string' && p.trim() !== '').map((p) => p.trim()))].slice(0, 20)
      : [],
    // Nome de fonte: letras, números, espaço e hífen (vai para CSS/xterm).
    terminalFontFamily: String(input.terminalFontFamily ?? '').trim().replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 60),
    terminalFontSize: Math.min(20, Math.max(10, Math.round(Number(input.terminalFontSize) || DEFAULTS.terminalFontSize))),
    shortcuts: sanitizeShortcuts(input.shortcuts),
    finalizeMessage: String(input.finalizeMessage ?? '').trim().slice(0, 4000) || DEFAULTS.finalizeMessage,
    autoOpenObsidian: input.autoOpenObsidian === undefined ? true : Boolean(input.autoOpenObsidian),
    openLinksInCockpit: input.openLinksInCockpit === undefined ? true : Boolean(input.openLinksInCockpit),
    pomodoro: sanitizePomodoroConfig(input.pomodoro),
    quickCapture: input.quickCapture === undefined ? true : Boolean(input.quickCapture),
    dailyDir: sanitizeDailyDir(input.dailyDir)
  }
  store().set('config', next)
  return next
}
