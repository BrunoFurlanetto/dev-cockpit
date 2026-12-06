import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import type { SshServer, SshServerList } from '@shared/ipc'
import { allSshServerIds, getSshServers, setSshServers, type StoredSshServer } from './state'
import { SSH_COMMAND_PREFIX, sanitizeServer, sshCommand } from './sshCore'

/**
 * Servidores SSH por projeto. As senhas ficam num arquivo à parte, cifrado
 * inteiro com safeStorage (DPAPI no Windows, atrelado ao usuário do sistema).
 * Sem safeStorage disponível a senha não é salva. Nenhuma senha sai do
 * processo main: o renderer só sabe se existe uma (`hasPassword`).
 */

const secretsFile = (): string => join(app.getPath('userData'), 'ssh-secrets.bin')

function readSecrets(): Record<string, string> {
  if (!existsSync(secretsFile()) || !safeStorage.isEncryptionAvailable()) return {}
  try {
    const parsed = JSON.parse(safeStorage.decryptString(readFileSync(secretsFile()))) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function writeSecrets(secrets: Record<string, string>): void {
  // Só guarda senhas de servidores que ainda existem.
  const ids = allSshServerIds()
  const kept = Object.fromEntries(Object.entries(secrets).filter(([id, pw]) => ids.has(id) && typeof pw === 'string' && pw))
  if (Object.keys(kept).length === 0) {
    rmSync(secretsFile(), { force: true })
    return
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Criptografia do sistema indisponível: a senha não foi salva')
  writeFileSync(secretsFile(), safeStorage.encryptString(JSON.stringify(kept)))
}

function list(projectId: string): SshServerList {
  const secrets = readSecrets()
  const servers: SshServer[] = getSshServers(projectId).map((s) => ({ ...s, hasPassword: Boolean(secrets[s.id]) }))
  return { servers, canStorePassword: safeStorage.isEncryptionAvailable() }
}

export function listSshServers(projectId: string): SshServerList {
  return list(projectId)
}

export function saveSshServer(projectId: string, input: unknown, password: unknown): SshServerList {
  const clean = sanitizeServer(input)
  const rawId = (input as { id?: unknown } | null)?.id
  const servers = getSshServers(projectId)
  const existing = typeof rawId === 'string' ? servers.find((s) => s.id === rawId) : undefined
  const server: StoredSshServer = { id: existing?.id ?? randomUUID(), ...clean }
  if (password !== undefined && password !== null && typeof password !== 'string') throw new Error('Senha inválida')
  if (typeof password === 'string' && password !== '' && !safeStorage.isEncryptionAvailable()) {
    throw new Error('Criptografia do sistema indisponível: cadastre sem senha (use chave SSH)')
  }
  if (typeof password === 'string' && /[\r\n]/.test(password)) throw new Error('A senha não pode ter quebra de linha')
  setSshServers(projectId, existing ? servers.map((s) => (s.id === server.id ? server : s)) : [...servers, server])
  if (password !== undefined) {
    const secrets = readSecrets()
    if (password) secrets[server.id] = password
    else delete secrets[server.id]
    writeSecrets(secrets)
  }
  return list(projectId)
}

export function removeSshServer(projectId: string, id: unknown): SshServerList {
  setSshServers(
    projectId,
    getSshServers(projectId).filter((s) => s.id !== id)
  )
  writeSecrets(readSecrets())
  return list(projectId)
}

/** `ssh:<id>` → comando e título da aba; null se não existir. */
export function resolveSshCommand(projectId: string, commandId: string): { command: string; title: string; serverId: string } | null {
  if (!commandId.startsWith(SSH_COMMAND_PREFIX)) return null
  const id = commandId.slice(SSH_COMMAND_PREFIX.length)
  const s = getSshServers(projectId).find((x) => x.id === id)
  return s ? { command: sshCommand(s), title: `ssh · ${s.label}`, serverId: s.id } : null
}

/** Lida só no momento do prompt; não fica guardada em memória. */
export function sshPassword(serverId: string): string | null {
  return readSecrets()[serverId] ?? null
}
