// Partes puras da consulta de PRs (sem electron): remote, credencial, GraphQL e normalização.
import { parseCloneLink, type CloneTarget } from '@shared/cloneLink'
import type { PrComment, PrErrorKind, PrReview, PrReviewThread, PullRequestDetail, PullRequestList, PullRequestSummary } from '@shared/ipc'

export class GithubError extends Error {
  constructor(
    public kind: Exclude<PrErrorKind, 'no-remote'>,
    message: string,
    public resetAt?: string
  ) {
    super(message)
  }
}

/** URL do remote → owner/repo, só para github.com. Token embutido na URL é descartado. */
export function parseGithubRemote(url: string): { owner: string; repo: string } | null {
  const u = url.trim()
  const m =
    u.match(/^(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i) ??
    u.match(/^[^@/\s]+@github\.com:([^/]+)\/([^/]+?)(?:\.git)?\/?$/i)
  return m ? { owner: m[1], repo: m[2] } : null
}

/** Saída de `git credential fill` → valor de password=, ou null. */
export function parseCredentialOutput(stdout: string): string | null {
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith('password=')) return line.slice('password='.length) || null
  }
  return null
}

const MAX_PRS = 50
const MAX_THREADS = 100
const MAX_THREAD_COMMENTS = 50
const MAX_COMMENTS = 100
const MAX_REVIEWS = 50

export const PR_LIST_QUERY = `query($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) {
    pullRequests(states: OPEN, first: ${MAX_PRS}, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage }
      nodes {
        number title url isDraft updatedAt headRefName baseRefName
        author { login }
        comments { totalCount }
        reviewThreads { totalCount }
      }
    }
  }
}`

export const PR_DETAIL_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      number title url isDraft updatedAt headRefName baseRefName
      author { login }
      comments(first: ${MAX_COMMENTS}) {
        totalCount
        pageInfo { hasNextPage }
        nodes { id author { login } body createdAt url }
      }
      reviews(first: ${MAX_REVIEWS}) {
        pageInfo { hasNextPage }
        nodes { id author { login } state body createdAt url }
      }
      reviewThreads(first: ${MAX_THREADS}) {
        pageInfo { hasNextPage }
        nodes {
          id path line originalLine isResolved isOutdated
          comments(first: ${MAX_THREAD_COMMENTS}) {
            pageInfo { hasNextPage }
            nodes { id author { login } body createdAt url diffHunk }
          }
        }
      }
    }
  }
}`

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any

function checkErrors(json: Json): void {
  const errors = json?.errors
  if (Array.isArray(errors) && errors.length) {
    const msg = errors.map((e: Json) => String(e?.message ?? 'erro')).join('; ')
    const forbidden = errors.some((e: Json) => e?.type === 'FORBIDDEN')
    throw new GithubError(forbidden ? 'forbidden' : 'graphql', msg)
  }
}

const login = (a: Json): string => (typeof a?.login === 'string' ? a.login : 'ghost')
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

function repository(json: Json): Json {
  checkErrors(json)
  const repo = json?.data?.repository
  if (!repo) throw new GithubError('graphql', 'repositório não encontrado ou sem acesso')
  return repo
}

const comment = (c: Json): PrComment => ({ id: str(c?.id), author: login(c?.author), body: str(c?.body), createdAt: str(c?.createdAt), url: str(c?.url) })

export function normalizePrList(json: Json): PullRequestList {
  const prs = repository(json)?.pullRequests
  const nodes: Json[] = prs?.nodes ?? []
  const items = nodes.map((n) => ({
    number: Number(n.number),
    title: str(n.title),
    url: str(n.url),
    isDraft: Boolean(n.isDraft),
    updatedAt: str(n.updatedAt),
    headRef: str(n.headRefName),
    baseRef: str(n.baseRefName),
    author: login(n.author),
    commentCount: Number(n.comments?.totalCount ?? 0) + Number(n.reviewThreads?.totalCount ?? 0)
  }))
  return { items, hasMore: Boolean(prs?.pageInfo?.hasNextPage) }
}

export function normalizePrDetail(json: Json): PullRequestDetail {
  const pr = repository(json)?.pullRequest
  if (!pr) throw new GithubError('graphql', 'PR não encontrado')
  const threadNodes: Json[] = pr.reviewThreads?.nodes ?? []
  const threads: PrReviewThread[] = threadNodes.map((t) => {
    const cs: Json[] = t.comments?.nodes ?? []
    return {
      id: str(t.id),
      path: str(t.path),
      line: typeof t.line === 'number' ? t.line : typeof t.originalLine === 'number' ? t.originalLine : null,
      isResolved: Boolean(t.isResolved),
      isOutdated: Boolean(t.isOutdated),
      diffHunk: str(cs[0]?.diffHunk),
      comments: cs.map(comment)
    }
  })
  const reviews: PrReview[] = (pr.reviews?.nodes ?? []).map((r: Json) => ({ ...comment(r), state: str(r.state) }))
  const comments = (pr.comments?.nodes ?? []).map(comment)
  const truncated =
    Boolean(pr.comments?.pageInfo?.hasNextPage) ||
    Boolean(pr.reviews?.pageInfo?.hasNextPage) ||
    Boolean(pr.reviewThreads?.pageInfo?.hasNextPage) ||
    threadNodes.some((t) => Boolean(t.comments?.pageInfo?.hasNextPage))
  return {
    number: Number(pr.number),
    title: str(pr.title),
    url: str(pr.url),
    isDraft: Boolean(pr.isDraft),
    updatedAt: str(pr.updatedAt),
    headRef: str(pr.headRefName),
    baseRef: str(pr.baseRefName),
    author: login(pr.author),
    commentCount: Number(pr.comments?.totalCount ?? comments.length) + threads.length,
    comments,
    reviews,
    threads,
    truncated
  }
}

/**
 * Tenta cada fonte de token em ordem (GCM, depois manual). Credencial sem acesso
 * (auth/forbidden) passa para a próxima: ex. token do GCM não autorizado no SSO da org
 * e PAT manual autorizado. Outros erros não trocam de token.
 */
export async function withTokenFallback<T>(sources: (() => Promise<string | null>)[], attempt: (token: string) => Promise<T>): Promise<T> {
  let last: GithubError | null = null
  for (const source of sources) {
    const token = await source()
    if (!token) continue
    try {
      return await attempt(token)
    } catch (err) {
      if (err instanceof GithubError && (err.kind === 'auth' || err.kind === 'forbidden')) {
        last = err
        continue
      }
      throw err
    }
  }
  throw last ?? new GithubError('no-token', 'Nenhuma credencial do GitHub encontrada')
}

/** Resposta de erro de `POST /user/repos` → mensagem para o usuário. Nunca inclui o token. */
export function createRepoErrorMessage(status: number, body: unknown): string {
  const json: Json = body && typeof body === 'object' ? body : {}
  if (status === 401) return 'Credencial do GitHub inválida ou expirada. Entre de novo pelo Git Credential Manager ou troque o token.'
  // Token sem escopo de criação pode vir como 403 ou 404.
  if (status === 403 || status === 404) {
    return 'A credencial do GitHub não pode criar repositórios. O token precisa do escopo "repo" (ou "public_repo" para repositórios públicos).'
  }
  if (status === 422) {
    const errors: string[] = Array.isArray(json.errors) ? json.errors.map((e: Json) => str(e?.message)).filter(Boolean) : []
    if (errors.some((m) => /already exists/i.test(m))) return 'Já existe um repositório com esse nome na sua conta.'
    const detail = errors.join('; ') || str(json.message)
    if (detail) return `O GitHub recusou a criação: ${detail}`
  }
  return `O GitHub respondeu ${status} ao criar o repositório.`
}

export interface CreatedRepo extends CloneTarget {
  htmlUrl: string
}

/**
 * Resposta de `POST /user/repos` → alvo de clone. A URL é remontada a partir de
 * owner.login e name validados; clone_url e html_url da resposta são ignorados.
 */
export function parseCreatedRepo(body: unknown): CreatedRepo | null {
  const json: Json = body && typeof body === 'object' ? body : {}
  const owner = str(json.owner?.login)
  const name = str(json.name)
  if (!owner || !name) return null
  const target = parseCloneLink(`https://github.com/${owner}/${name}`)
  if (!target || target.owner !== owner || target.repo !== name) return null
  return { ...target, htmlUrl: `https://github.com/${owner}/${name}` }
}
