// Obsidian garantido antes do Claude: o MCP `obsidian` (SSE) só existe com o app aberto.
// O cockpit só LÊ o ~/.claude.json; nunca escreve nele nem na configuração do Obsidian.
import { promises as fs } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { shell } from 'electron'
import type { ObsidianStatus } from '@shared/ipc'
import { getConfig } from './config'
import {
  OBSIDIAN_POLL_MS,
  PORT_CHECK_TIMEOUT_MS,
  clampWait,
  obsidianEndpoint,
  obsidianOpenUrl,
  sharedWait,
  waitForPort
} from './obsidianCore'

/** Relido a cada checagem: o arquivo é a fonte de verdade (sem watcher). */
async function readEndpoint(projectPath: string | null): Promise<{ port: number } | null> {
  try {
    return obsidianEndpoint(await fs.readFile(join(homedir(), '.claude.json'), 'utf8'), projectPath)
  } catch {
    return null
  }
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    const done = (ok: boolean): void => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(PORT_CHECK_TIMEOUT_MS)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

export async function obsidianStatus(projectPath: string | null): Promise<ObsidianStatus> {
  const ep = await readEndpoint(projectPath)
  if (!ep) return { configured: false, connected: false }
  return { configured: true, connected: await portOpen(ep.port), port: ep.port }
}

export function openObsidian(): void {
  void shell.openExternal(obsidianOpenUrl(getConfig().vaultDir)).catch(() => undefined)
}

/** Espera a porta abrir (até `timeoutMs`, limitado a 20 s). Abre o Obsidian uma vez por ciclo se a config permitir. */
export async function waitObsidianReady(projectPath: string, timeoutMs: unknown): Promise<{ connected: boolean }> {
  const ep = await readEndpoint(projectPath)
  if (!ep) return { connected: false }
  const connected = await sharedWait(ep.port, async () => {
    if (await portOpen(ep.port)) return true
    if (getConfig().autoOpenObsidian) openObsidian()
    return waitForPort(() => portOpen(ep.port), { timeoutMs: clampWait(timeoutMs), intervalMs: OBSIDIAN_POLL_MS })
  })
  return { connected }
}

/** Ao iniciar o cockpit: abre o Obsidian se o MCP (escopo de usuário) está fora do ar. Não espera. */
export async function openObsidianAtStartup(): Promise<void> {
  if (!getConfig().autoOpenObsidian) return
  const s = await obsidianStatus(null)
  if (s.configured && !s.connected) openObsidian()
}
