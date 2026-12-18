import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateRepoName } from '../src/shared/repoName'
import { createRepoErrorMessage, parseCreatedRepo } from '../src/main/githubCore'
import { cancelCreate, createAndClone, type CreateRepoDeps } from '../src/main/createRepo'

test.each(['meu-projeto', 'a', 'A.b_c-1', 'x'.repeat(100), 'site.github.io'])('nome válido: %s', (name) => {
  expect(validateRepoName(name)).toBeNull()
})

test.each([
  ['', 'Informe o nome do repositório.'],
  ['   ', 'Informe o nome do repositório.'],
  ['x'.repeat(101), 'O nome pode ter no máximo 100 caracteres.'],
  ['a b', 'Use só letras, números, ponto, hífen e sublinhado.'],
  ['ação', 'Use só letras, números, ponto, hífen e sublinhado.'],
  ['a/b', 'Use só letras, números, ponto, hífen e sublinhado.'],
  [' meu', 'Use só letras, números, ponto, hífen e sublinhado.'],
  ['.github', 'Nomes iniciados por ponto não aparecem no cockpit.'],
  ['..', 'Nomes iniciados por ponto não aparecem no cockpit.']
])('nome inválido: %j', (name, message) => {
  expect(validateRepoName(name)).toBe(message)
})

describe('createRepoErrorMessage', () => {
  test('422 de nome já existente', () => {
    const body = {
      message: 'Repository creation failed.',
      errors: [{ resource: 'Repository', code: 'custom', field: 'name', message: 'name already exists on this account' }]
    }
    expect(createRepoErrorMessage(422, body)).toBe('Já existe um repositório com esse nome na sua conta.')
  })

  test('422 com outro erro mostra a mensagem do GitHub', () => {
    const body = { message: 'Repository creation failed.', errors: [{ message: 'name is too long' }] }
    expect(createRepoErrorMessage(422, body)).toBe('O GitHub recusou a criação: name is too long')
  })

  test('422 sem lista de erros usa a mensagem principal', () => {
    expect(createRepoErrorMessage(422, { message: 'Validation Failed' })).toBe('O GitHub recusou a criação: Validation Failed')
  })

  test('401 pede novo login', () => {
    expect(createRepoErrorMessage(401, {})).toBe('Credencial do GitHub inválida ou expirada. Entre de novo pelo Git Credential Manager ou troque o token.')
  })

  test.each([403, 404])('%i explica o escopo necessário', (status) => {
    expect(createRepoErrorMessage(status, {})).toBe(
      'A credencial do GitHub não pode criar repositórios. O token precisa do escopo "repo" (ou "public_repo" para repositórios públicos).'
    )
  })

  test('5xx e corpo estranho viram mensagem genérica com o status', () => {
    expect(createRepoErrorMessage(502, null)).toBe('O GitHub respondeu 502 ao criar o repositório.')
    expect(createRepoErrorMessage(400, 'oops')).toBe('O GitHub respondeu 400 ao criar o repositório.')
  })
})

describe('parseCreatedRepo', () => {
  test('resposta do GitHub → alvo de clone', () => {
    const json = { name: 'novo', owner: { login: 'Bruno' }, html_url: 'https://github.com/Bruno/novo', clone_url: 'https://x@evil.com/y.git' }
    expect(parseCreatedRepo(json)).toEqual({
      owner: 'Bruno',
      repo: 'novo',
      url: 'https://github.com/Bruno/novo.git',
      htmlUrl: 'https://github.com/Bruno/novo'
    })
  })

  test.each([
    [null],
    [{}],
    [{ name: 'novo' }],
    [{ name: '../x', owner: { login: 'a' } }],
    [{ name: 'novo', owner: { login: 'a b' } }]
  ])('resposta malformada: %j', (json) => {
    expect(parseCreatedRepo(json)).toBeNull()
  })
})

describe('createAndClone', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cockpit-create-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const created = { owner: 'eu', repo: 'novo', url: 'https://github.com/eu/novo.git', htmlUrl: 'https://github.com/eu/novo' }

  function fakeDeps(over: Partial<CreateRepoDeps> = {}): CreateRepoDeps & { calls: string[] } {
    const calls: string[] = []
    return {
      calls,
      create: async (name, isPrivate) => {
        calls.push(`create:${name}:${isPrivate}`)
        return { ok: true, repo: { ...created, repo: name } }
      },
      clone: async (target) => {
        calls.push(`clone:${target.url}`)
        return { ok: true, projectId: target.repo }
      },
      cloneBusy: () => false,
      delay: async () => {
        calls.push('delay')
      },
      ...over
    }
  }

  test('cria e clona, devolvendo o projeto', async () => {
    const deps = fakeDeps()
    expect(await createAndClone(dir, 'novo', true, deps)).toEqual({ ok: true, projectId: 'novo' })
    expect(deps.calls).toEqual(['create:novo:true', 'clone:https://github.com/eu/novo.git'])
  })

  test('nome inválido não chama a API', async () => {
    const deps = fakeDeps()
    const r = await createAndClone(dir, 'a b', false, deps)
    expect(r).toEqual({ ok: false, canceled: false, message: 'Use só letras, números, ponto, hífen e sublinhado.' })
    expect(deps.calls).toEqual([])
  })

  test('pasta local existente não chama a API', async () => {
    mkdirSync(join(dir, 'novo'))
    const deps = fakeDeps()
    const r = await createAndClone(dir, 'novo', false, deps)
    expect(r).toEqual({ ok: false, canceled: false, message: 'Já existe uma pasta "novo" nos seus projetos.' })
    expect(deps.calls).toEqual([])
  })

  test('pasta de projetos inexistente não chama a API', async () => {
    const deps = fakeDeps()
    const r = await createAndClone(join(dir, 'nao-existe'), 'novo', false, deps)
    expect(r).toEqual({ ok: false, canceled: false, message: 'A pasta de projetos não existe ou não pôde ser lida.' })
    expect(deps.calls).toEqual([])
  })

  test('clone em andamento não chama a API', async () => {
    const deps = fakeDeps({ cloneBusy: () => true })
    const r = await createAndClone(dir, 'novo', false, deps)
    expect(r).toEqual({ ok: false, canceled: false, message: 'Já há um clone em andamento.' })
    expect(deps.calls).toEqual([])
  })

  test('erro da API volta como mensagem e não clona', async () => {
    const deps = fakeDeps({ create: async () => ({ ok: false, message: 'Já existe um repositório com esse nome na sua conta.' }) })
    const r = await createAndClone(dir, 'novo', false, deps)
    expect(r).toEqual({ ok: false, canceled: false, message: 'Já existe um repositório com esse nome na sua conta.' })
    expect(deps.calls).toEqual([])
  })

  test('clone falha uma vez → espera e tenta de novo', async () => {
    let n = 0
    const deps = fakeDeps({
      clone: async (t) => (++n === 1 ? { ok: false, canceled: false, message: 'repo não encontrado' } : { ok: true, projectId: t.repo })
    })
    expect(await createAndClone(dir, 'novo', false, deps)).toEqual({ ok: true, projectId: 'novo' })
    expect(deps.calls).toEqual(['create:novo:false', 'delay'])
    expect(n).toBe(2)
  })

  test('clone falha duas vezes → link do repositório criado, sem apagar nada', async () => {
    const deps = fakeDeps({ clone: async () => ({ ok: false, canceled: false, message: 'falha de rede' }) })
    const r = await createAndClone(dir, 'novo', false, deps)
    expect(r).toEqual({
      ok: false,
      canceled: false,
      message: 'O repositório foi criado no GitHub, mas o clone falhou: falha de rede',
      repoUrl: 'https://github.com/eu/novo'
    })
    expect(deps.calls).toEqual(['create:novo:false', 'delay'])
  })

  test('clone cancelado não tenta de novo e devolve o link', async () => {
    let n = 0
    const deps = fakeDeps({
      clone: async () => {
        n++
        return { ok: false, canceled: true, message: 'Clone cancelado.' }
      }
    })
    const r = await createAndClone(dir, 'novo', false, deps)
    expect(r).toEqual({
      ok: false,
      canceled: true,
      message: 'O repositório foi criado no GitHub, mas o clone foi cancelado.',
      repoUrl: 'https://github.com/eu/novo'
    })
    expect(n).toBe(1)
  })

  test('segunda criação enquanto a primeira está em andamento é recusada', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const deps = fakeDeps({
      create: async (name) => {
        await gate
        return { ok: true, repo: { ...created, repo: name } }
      }
    })
    const first = createAndClone(dir, 'novo', false, deps)
    const second = await createAndClone(dir, 'outro', false, deps)
    expect(second).toEqual({ ok: false, canceled: false, message: 'Já há uma criação de repositório em andamento.' })
    release()
    expect(await first).toEqual({ ok: true, projectId: 'novo' })
  })

  test('cancelar durante a espera não tenta clonar de novo', async () => {
    let n = 0
    const deps = fakeDeps({
      clone: async () => {
        n++
        return { ok: false, canceled: false, message: 'repo não encontrado' }
      },
      delay: async () => cancelCreate()
    })
    const r = await createAndClone(dir, 'novo', false, deps)
    expect(r).toEqual({
      ok: false,
      canceled: true,
      message: 'O repositório foi criado no GitHub, mas o clone foi cancelado.',
      repoUrl: 'https://github.com/eu/novo'
    })
    expect(n).toBe(1)
  })

  test('cancelamento de uma criação anterior não afeta a próxima', async () => {
    let n = 0
    const first = fakeDeps({ clone: async () => ({ ok: false, canceled: false, message: 'x' }), delay: async () => cancelCreate() })
    await createAndClone(dir, 'novo', false, first)
    const deps = fakeDeps({
      clone: async (t) => (++n === 1 ? { ok: false, canceled: false, message: 'x' } : { ok: true, projectId: t.repo })
    })
    expect(await createAndClone(dir, 'outro', false, deps)).toEqual({ ok: true, projectId: 'outro' })
  })
})
