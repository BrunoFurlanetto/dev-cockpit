import fixture from './fixtures/pr-detail.json'
import { parseGithubRemote, parseCredentialOutput, normalizePrList, normalizePrDetail, GithubError } from '../src/main/githubCore'

test.each([
  ['https://github.com/a/b.git', { owner: 'a', repo: 'b' }],
  ['git@github.com:a/b.git', { owner: 'a', repo: 'b' }],
  ['https://ghp_SECRET@github.com/a/b', { owner: 'a', repo: 'b' }],
  ['ssh://git@github.com/a/b', { owner: 'a', repo: 'b' }],
  ['https://github.com/a/b/', { owner: 'a', repo: 'b' }],
  ['https://gitlab.com/a/b.git', null],
  ['', null]
])('parseGithubRemote(%s)', (u, exp) => expect(parseGithubRemote(u)).toEqual(exp))

test('parseCredentialOutput', () => {
  expect(parseCredentialOutput('protocol=https\nhost=github.com\nusername=x\npassword=tok\n')).toBe('tok')
  expect(parseCredentialOutput('protocol=https\r\npassword=tok2\r\n')).toBe('tok2')
  expect(parseCredentialOutput('')).toBeNull()
})

test('normalizePrDetail a partir da fixture', () => {
  const d = normalizePrDetail(fixture)
  expect(d).toMatchObject({ number: 42, headRef: 'feature/x', baseRef: 'main', author: 'pedro', truncated: false })
  expect(d.comments[0].body).toBe('Geral: revisar nomes')
  expect(d.reviews[0].state).toBe('CHANGES_REQUESTED')
  expect(d.threads[0]).toMatchObject({ path: 'src/main/time.ts', line: 88, isOutdated: true, isResolved: false })
  expect(d.threads[0].diffHunk).toContain('@@ -80,6')
  expect(d.threads[0].comments).toHaveLength(2)
  expect(d.threads[0].comments[1].author).toBe('ghost')
})

test('normalizePrList', () => {
  const list = normalizePrList({
    data: {
      repository: {
        pullRequests: {
          pageInfo: { hasNextPage: false },
          nodes: [
            { number: 7, title: 'T', url: 'u', isDraft: true, updatedAt: 'd', headRefName: 'h', baseRefName: 'main', author: { login: 'z' }, comments: { totalCount: 2 }, reviewThreads: { totalCount: 3 } }
          ]
        }
      }
    }
  })
  expect(list.items).toEqual([{ number: 7, title: 'T', url: 'u', isDraft: true, updatedAt: 'd', headRef: 'h', baseRef: 'main', author: 'z', commentCount: 5 }])
  expect(list.hasMore).toBe(false)
})

test('normalizePrList: hasNextPage vira hasMore', () => {
  const base = (has: boolean) => ({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: has }, nodes: [] } } } })
  expect(normalizePrList(base(true)).hasMore).toBe(true)
  expect(normalizePrList(base(false))).toEqual({ items: [], hasMore: false })
})

test('data parcial + errors vira GithubError, não lista vazia', () => {
  expect(() => normalizePrList({ data: { repository: null }, errors: [{ type: 'FORBIDDEN', message: 'SAML' }] })).toThrow(GithubError)
})

test('repositório inexistente vira erro', () => {
  expect(() => normalizePrList({ data: { repository: null } })).toThrow(GithubError)
})

describe('withTokenFallback', () => {
  test('token do GCM sem acesso (forbidden/auth) → tenta o token manual', async () => {
    const { withTokenFallback, GithubError } = await import('../src/main/githubCore')
    const used: string[] = []
    const r = await withTokenFallback([async () => 'gcm', async () => 'manual'], async (t) => {
      used.push(t)
      if (t === 'gcm') throw new GithubError('forbidden', 'x')
      return 'ok'
    })
    expect(r).toBe('ok')
    expect(used).toEqual(['gcm', 'manual'])
  })
  test('sem nenhum token → no-token', async () => {
    const { withTokenFallback } = await import('../src/main/githubCore')
    await expect(withTokenFallback([async () => null, async () => null], async () => 'ok')).rejects.toMatchObject({ kind: 'no-token' })
  })
  test('erro de rede não troca de token; último erro de auth é propagado', async () => {
    const { withTokenFallback, GithubError } = await import('../src/main/githubCore')
    await expect(
      withTokenFallback([async () => 'gcm', async () => 'manual'], async () => {
        throw new GithubError('network', 'x')
      })
    ).rejects.toMatchObject({ kind: 'network' })
    await expect(
      withTokenFallback([async () => 'gcm', async () => 'manual'], async () => {
        throw new GithubError('auth', 'x')
      })
    ).rejects.toMatchObject({ kind: 'auth' })
  })
})
