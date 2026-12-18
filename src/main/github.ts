import { spawn } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import type { PrResult, PullRequestDetail, PullRequestList } from '@shared/ipc'
import { createRepoErrorMessage, parseCreatedRepo, type CreatedRepo, GithubError, withTokenFallback, normalizePrDetail, normalizePrList, parseCredentialOutput, parseGithubRemote, PR_DETAIL_QUERY, PR_LIST_QUERY } from './githubCore'

/**
 * PRs abertos do projeto, só leitura, via GraphQL do GitHub.
 * Token: login global do Git Credential Manager (sempre fora da pasta do
 * projeto, para ignorar config local de agentes) ou token manual cifrado
 * com safeStorage. O token nunca sai do processo main nem vai para log.
 */

const CREDENTIAL_TIMEOUT_MS = 5000
const tokenFile = (): string => join(app.getPath('userData'), 'github-token.bin')

function runGit(args: string[], cwd: string, input?: string): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve) => {
    let stdout = ''
    let done = false
    const child = spawn('git', args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }
    })
    const finish = (code: number | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ code, stdout })
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(null)
    }, CREDENTIAL_TIMEOUT_MS)
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()))
    child.on('error', () => finish(-1))
    child.on('close', (code) => finish(code))
    if (input !== undefined) child.stdin.end(input)
  })
}

async function credentialToken(): Promise<string | null> {
  const r = await runGit(['credential', 'fill'], app.getPath('userData'), 'protocol=https\nhost=github.com\n\n')
  return r.code === 0 ? parseCredentialOutput(r.stdout) : null
}

async function manualToken(): Promise<string | null> {
  if (!existsSync(tokenFile()) || !safeStorage.isEncryptionAvailable()) return null
  try {
    return safeStorage.decryptString(await fs.readFile(tokenFile())) || null
  } catch {
    return null
  }
}

export async function setGithubToken(token: string | null): Promise<boolean> {
  if (!token) {
    await fs.rm(tokenFile(), { force: true })
    return true
  }
  if (!safeStorage.isEncryptionAvailable()) return false
  await fs.writeFile(tokenFile(), safeStorage.encryptString(token.trim()))
  return true
}

async function repoOf(cwd: string): Promise<{ owner: string; repo: string } | null> {
  const r = await runGit(['remote', 'get-url', 'origin'], cwd)
  return r.code === 0 ? parseGithubRemote(r.stdout) : null
}

async function graphql(token: string, query: string, variables: Record<string, unknown>): Promise<unknown> {
  let res: Response
  try {
    res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'dev-cockpit' },
      body: JSON.stringify({ query, variables })
    })
  } catch (err) {
    throw new GithubError('network', `sem conexão com o GitHub (${err instanceof Error ? err.message : 'erro de rede'})`)
  }
  if (res.status === 401) throw new GithubError('auth', 'credencial do GitHub inválida ou expirada')
  if (res.status === 403) {
    if (res.headers.get('x-ratelimit-remaining') === '0') {
      const reset = Number(res.headers.get('x-ratelimit-reset'))
      throw new GithubError('rate-limit', 'limite de requisições do GitHub atingido', reset ? new Date(reset * 1000).toISOString() : undefined)
    }
    throw new GithubError('forbidden', 'credencial sem acesso a este repositório')
  }
  if (!res.ok) throw new GithubError('network', `GitHub respondeu ${res.status}`)
  return res.json()
}

async function withRepo<T>(cwd: string, fn: (token: string, owner: string, repo: string) => Promise<T>): Promise<PrResult<T>> {
  const r = await repoOf(cwd)
  if (!r) return { ok: false, error: { kind: 'no-remote', message: 'PRs disponíveis só para repositórios do GitHub' } }
  try {
    return { ok: true, data: await withTokenFallback([credentialToken, manualToken], (token) => fn(token, r.owner, r.repo)) }
  } catch (err) {
    if (err instanceof GithubError) return { ok: false, error: { kind: err.kind, message: err.message, resetAt: err.resetAt } }
    return { ok: false, error: { kind: 'network', message: 'falha ao consultar o GitHub' } }
  }
}

export function listPullRequests(cwd: string): Promise<PrResult<PullRequestList>> {
  return withRepo(cwd, async (token, owner, repo) => normalizePrList(await graphql(token, PR_LIST_QUERY, { owner, repo })))
}

export function pullRequestDetail(cwd: string, number: number): Promise<PrResult<PullRequestDetail>> {
  return withRepo(cwd, async (token, owner, repo) => normalizePrDetail(await graphql(token, PR_DETAIL_QUERY, { owner, repo, number })))
}

/**
 * Cria um repositório privado ou público na conta do usuário, com README inicial
 * (auto_init) para que o clone seguinte já tenha uma branch. 401/403/404 passam
 * para a próxima credencial; a mensagem final nunca inclui o token.
 */
export async function createRepository(name: string, isPrivate: boolean): Promise<{ ok: true; repo: CreatedRepo } | { ok: false; message: string }> {
  try {
    const repo = await withTokenFallback([credentialToken, manualToken], async (token) => {
      let res: Response
      try {
        res = await fetch('https://api.github.com/user/repos', {
          method: 'POST',
          headers: {
            Authorization: `bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
            'User-Agent': 'dev-cockpit'
          },
          body: JSON.stringify({ name, private: isPrivate, auto_init: true })
        })
      } catch (err) {
        throw new GithubError('network', `Sem conexão com o GitHub (${err instanceof Error ? err.message : 'erro de rede'}).`)
      }
      const body: unknown = await res.json().catch(() => null)
      if (res.status === 401) throw new GithubError('auth', createRepoErrorMessage(401, body))
      if (res.status === 403 || res.status === 404) throw new GithubError('forbidden', createRepoErrorMessage(res.status, body))
      if (res.status !== 201) throw new GithubError('network', createRepoErrorMessage(res.status, body))
      const created = parseCreatedRepo(body)
      if (!created) throw new GithubError('network', 'O GitHub criou o repositório, mas a resposta veio num formato inesperado.')
      return created
    })
    return { ok: true, repo }
  } catch (err) {
    if (err instanceof GithubError && err.kind === 'no-token') {
      return { ok: false, message: 'Nenhuma credencial do GitHub encontrada. Entre pelo Git Credential Manager ou configure um token.' }
    }
    if (err instanceof GithubError) return { ok: false, message: err.message }
    return { ok: false, message: 'Falha ao criar o repositório no GitHub.' }
  }
}
