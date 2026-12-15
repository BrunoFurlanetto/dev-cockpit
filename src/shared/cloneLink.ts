export interface CloneTarget {
  owner: string
  repo: string
  /** Sempre HTTPS e sem credenciais: remontada a partir de owner/repo validados. */
  url: string
}

/**
 * Link do GitHub colado pelo usuário → repositório a clonar. Aceita HTTPS (com
 * ou sem protocolo), SSH e páginas internas do repositório (/tree/..., /pull/...).
 */
export function parseCloneLink(input: string): CloneTarget | null {
  const m = input
    .trim()
    .match(/^(?:(?:(?:https?|ssh|git):\/\/)?(?:[^@/\s]+@)?(?:www\.)?github\.com(?::\d+)?\/|[^@/\s]+@github\.com:)([^/?#\s]+)\/([^/?#\s]+)(?:[/?#].*)?$/i)
  if (!m) return null
  const owner = m[1]
  const repo = m[2].replace(/\.git$/i, '')
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(owner)) return null
  if (!/^[A-Za-z0-9._-]+$/.test(repo) || /^\.+$/.test(repo)) return null
  return { owner, repo, url: `https://github.com/${owner}/${repo}.git` }
}
