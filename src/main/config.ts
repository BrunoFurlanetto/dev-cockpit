import Store from 'electron-store'
import type { AppConfig } from '@shared/ipc'

const DEFAULTS: AppConfig = {
  projectsDir: '',
  vaultDir: '',
  claudeCommand: 'claude',
  accent: '#5EE1F0',
  notifications: false
}

const ACCENTS = ['#5EE1F0', '#8B9CFF', '#4ADE80', '#F5B547']

// Criado sob demanda: o caminho de userData pode ser ajustado antes do primeiro uso.
let storeInstance: Store<{ config: AppConfig }> | null = null
function store(): Store<{ config: AppConfig }> {
  storeInstance ??= new Store<{ config: AppConfig }>({ name: 'config', defaults: { config: DEFAULTS } })
  return storeInstance
}

export function getConfig(): AppConfig {
  return { ...DEFAULTS, ...store().get('config') }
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
    notifications: Boolean(input.notifications)
  }
  store().set('config', next)
  return next
}
