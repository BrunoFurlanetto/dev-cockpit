import type { SshServer, SshServerInput } from '@shared/ipc'

/** Prefixo dos ids de comando das sessões SSH (`ssh:<id do servidor>`). */
export const SSH_COMMAND_PREFIX = 'ssh:'

const HOST_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,252})|\[[0-9A-Fa-f:.]{2,45}\])$/
const USER_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/

/**
 * Valida e normaliza o que veio do renderer. Host e usuário entram na linha de
 * comando do PowerShell, então só aceitam caracteres seguros (sem espaço, aspas,
 * `;`, `$` ou hífen inicial que vire opção do ssh).
 */
export function sanitizeServer(input: unknown): Omit<SshServer, 'id' | 'hasPassword'> {
  const raw = (input ?? {}) as Partial<SshServerInput>
  const label = String(raw.label ?? '').trim().slice(0, 40)
  const host = String(raw.host ?? '').trim()
  const user = String(raw.user ?? '').trim()
  const port = Number(raw.port ?? 22)
  if (!label) throw new Error('Informe um nome para o servidor')
  if (!HOST_RE.test(host)) throw new Error('Host inválido (use nome, IP ou [IPv6])')
  if (!USER_RE.test(user)) throw new Error('Usuário inválido')
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Porta inválida')
  return { label, host, user, port }
}

/** Linha de comando do ssh (roda dentro do PowerShell). */
export function sshCommand(s: Pick<SshServer, 'host' | 'user' | 'port'>): string {
  return `ssh -p ${s.port} ${s.user}@${s.host}`
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g
/** "user@host's password:" ou "Password:" no fim da saída (o ssh espera a digitação). */
const PASSWORD_PROMPT = /(?:^|['\s])password:\s*$/i

/**
 * Responde ao primeiro prompt de senha do ssh, uma vez só e só nos primeiros
 * `windowMs`. Se a senha estiver errada o ssh pergunta de novo: aí quem digita
 * é o usuário (nada de repetir uma senha recusada).
 */
export function passwordResponder(
  getPassword: () => string | null,
  write: (data: string) => void,
  opts: { windowMs?: number; now?: () => number } = {}
): (data: string) => void {
  const now = opts.now ?? Date.now
  const deadline = now() + (opts.windowMs ?? 60_000)
  let tail = ''
  let done = false
  return (data) => {
    if (done) return
    if (now() > deadline) {
      done = true
      return
    }
    tail = (tail + data).replace(ANSI, '').slice(-200)
    if (!PASSWORD_PROMPT.test(tail)) return
    done = true
    const pw = getPassword()
    if (pw) write(`${pw}\r`)
  }
}
