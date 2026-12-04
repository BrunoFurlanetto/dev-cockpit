// Partes puras da integração com o Obsidian (sem electron, sem fs, testáveis).

/** Espera máxima antes de abrir a sessão do Claude sem o MCP do vault. */
export const OBSIDIAN_WAIT_MS = 20_000
/** Intervalo entre checagens da porta durante a espera. */
export const OBSIDIAN_POLL_MS = 500
/** Timeout de uma conexão TCP de checagem. */
export const PORT_CHECK_TIMEOUT_MS = 500

type Json = Record<string, unknown>

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const normPath = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

function endpointOf(server: unknown): { port: number } | null {
  if (!isObj(server)) return null
  if (server.type !== 'sse' && server.type !== 'http') return null
  if (typeof server.url !== 'string') return null
  let url: URL
  try {
    url = new URL(server.url)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return null
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80)
  return { port }
}

/**
 * Endereço local do MCP `obsidian` lido do texto do `~/.claude.json`.
 * O escopo do projeto (`projects[<pasta>].mcpServers`) tem precedência sobre o de usuário.
 * Qualquer coisa fora de sse/http em localhost → null (recurso desligado).
 */
export function obsidianEndpoint(claudeJsonText: string, projectPath: string | null): { port: number } | null {
  let json: unknown
  try {
    json = JSON.parse(claudeJsonText)
  } catch {
    return null
  }
  if (!isObj(json)) return null
  if (projectPath && isObj(json.projects)) {
    const want = normPath(projectPath)
    for (const [key, proj] of Object.entries(json.projects)) {
      if (normPath(key) !== want || !isObj(proj) || !isObj(proj.mcpServers)) continue
      if ('obsidian' in proj.mcpServers) return endpointOf(proj.mcpServers.obsidian)
    }
  }
  return isObj(json.mcpServers) ? endpointOf(json.mcpServers.obsidian) : null
}

/** Link que abre o Obsidian no vault (nome = pasta de `vaultDir`); sem vault, abre o último. */
export function obsidianOpenUrl(vaultDir: string): string {
  const name = vaultDir.trim().replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
  return name ? `obsidian://open?vault=${encodeURIComponent(name)}` : 'obsidian://open'
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Checa até abrir, estourar o prazo ou ser cancelada. Prazo em tempo de relógio: checagens lentas também contam. */
export async function waitForPort(
  check: () => Promise<boolean>,
  opts: { timeoutMs: number; intervalMs: number; signal?: AbortSignal; sleep?: (ms: number) => Promise<void>; now?: () => number }
): Promise<boolean> {
  const sleep = opts.sleep ?? defaultSleep
  const now = opts.now ?? Date.now
  const end = now() + opts.timeoutMs
  for (;;) {
    if (opts.signal?.aborted) return false
    if (await check()) return true
    if (opts.signal?.aborted) return false
    const left = end - now()
    if (left <= 0) return false
    await sleep(Math.min(opts.intervalMs, left))
  }
}

/** Prazo vindo do renderer limitado a 0–20 s; inválido → 20 s. */
export function clampWait(ms: unknown): number {
  return typeof ms === 'number' && Number.isFinite(ms) ? Math.min(OBSIDIAN_WAIT_MS, Math.max(0, ms)) : OBSIDIAN_WAIT_MS
}

const inflight = new Map<number, Promise<boolean>>()

/** Pedidos simultâneos na mesma porta compartilham uma espera (uma abertura do Obsidian por ciclo). */
export function sharedWait(key: number, start: () => Promise<boolean>): Promise<boolean> {
  const running = inflight.get(key)
  if (running) return running
  const p = start().finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}
