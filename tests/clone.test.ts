import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseCloneLink } from '../src/shared/cloneLink'
import { cloneErrorMessage, parseCloneProgress } from '../src/main/cloneCore'
import { cancelClone, cloneRepo } from '../src/main/clone'

const ab = { owner: 'a', repo: 'b', url: 'https://github.com/a/b.git' }

test.each([
  ['https://github.com/a/b', ab],
  ['  https://github.com/a/b.git \n', ab],
  ['https://github.com/a/b/', ab],
  ['github.com/a/b', ab],
  ['https://www.github.com/a/b', ab],
  ['git@github.com:a/b.git', ab],
  ['ssh://git@github.com/a/b.git', ab],
  ['https://github.com/a/b/tree/main/src', ab],
  ['https://github.com/a/b/pull/12#issuecomment-1', ab],
  ['https://github.com/a/b?tab=readme-ov-file', ab],
  ['https://ghp_SECRET@github.com/a/b', ab],
  ['https://github.com/a/meu.site_x-1', { owner: 'a', repo: 'meu.site_x-1', url: 'https://github.com/a/meu.site_x-1.git' }],
  ['https://github.com/a', null],
  ['https://gitlab.com/a/b', null],
  ['https://github.com.evil.com/a/b', null],
  ['https://evil.com/github.com/a/b', null],
  ['https://github.com/a/..', null],
  ['https://github.com/a/.git', null],
  ['https://github.com/a/b%5Cc', null],
  ['--upload-pack=x', null],
  ['', null]
])('parseCloneLink(%s)', (input, expected) => expect(parseCloneLink(input)).toEqual(expected))

test('progresso: vale a última linha reconhecida do trecho', () => {
  expect(parseCloneProgress('Receiving objects:  10% (1/10)\rReceiving objects:  63% (6/10), 1 MiB\r')).toEqual({ phase: 'Recebendo objetos', percent: 63 })
  expect(parseCloneProgress('Resolving deltas: 100% (5/5), done.\nUpdating files:  7% (1/14)\r')).toEqual({ phase: 'Criando arquivos', percent: 7 })
  expect(parseCloneProgress("Cloning into 'x'...\n")).toBeNull()
})

test.each([
  ["remote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found", /não encontrado|sem acesso/],
  ["fatal: could not read Username for 'https://github.com': terminal prompts disabled", /login/i],
  ['fatal: unable to access: Could not resolve host: github.com', /conexão/i],
  ['error: unable to create file x: Filename too long\nfatal: unable to checkout working tree', /longos/],
  ['Error: spawn git ENOENT', /Git não encontrado/],
  ['lixo\nfatal: algo inesperado\n', /algo inesperado/]
])('mensagem de erro: %s', (stderr, expected) => expect(cloneErrorMessage(stderr)).toMatch(expected))

describe('cloneRepo', () => {
  let root: string
  let projects: string
  let target: { owner: string; repo: string; url: string }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cockpit-clone-test-'))
    projects = join(root, 'projetos')
    mkdirSync(projects)
    const origin = join(root, 'origem')
    mkdirSync(origin)
    writeFileSync(join(origin, 'README.md'), 'oi')
    const git = (...args: string[]): void => void execFileSync('git', args, { cwd: origin, stdio: 'ignore' })
    git('init')
    git('add', '.')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'x')
    target = { owner: 'a', repo: 'meu-repo', url: origin }
  })
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))

  test('clona com o nome do repositório e sem sobrar temporário', async () => {
    expect(await cloneRepo(projects, target, () => undefined)).toEqual({ ok: true, projectId: 'meu-repo' })
    expect(readFileSync(join(projects, 'meu-repo', 'README.md'), 'utf8')).toBe('oi')
    expect(readdirSync(projects)).toEqual(['meu-repo'])
  })

  test('não toca em pasta existente', async () => {
    mkdirSync(join(projects, 'meu-repo'))
    writeFileSync(join(projects, 'meu-repo', 'meu.txt'), 'intacto')
    const r = await cloneRepo(projects, target, () => undefined)
    expect(r).toMatchObject({ ok: false, canceled: false, message: expect.stringContaining('Já existe') })
    expect(readdirSync(join(projects, 'meu-repo'))).toEqual(['meu.txt'])
  })

  test('falha do git não deixa pasta', async () => {
    const r = await cloneRepo(projects, { ...target, url: join(root, 'nao-existe') }, () => undefined)
    expect(r).toMatchObject({ ok: false, canceled: false })
    expect(readdirSync(projects)).toEqual([])
  })

  test('cancelar não deixa pasta e libera o próximo clone', async () => {
    const p = cloneRepo(projects, target, () => undefined)
    expect(await cloneRepo(projects, target, () => undefined)).toMatchObject({ ok: false, message: expect.stringContaining('em andamento') })
    cancelClone()
    expect(await p).toMatchObject({ ok: false, canceled: true })
    expect(readdirSync(projects)).toEqual([])
    expect(await cloneRepo(projects, target, () => undefined)).toMatchObject({ ok: true })
  })

  test('recusa nome com ponto inicial e pasta de projetos ausente', async () => {
    expect(await cloneRepo(projects, { ...target, repo: '.github' }, () => undefined)).toMatchObject({ ok: false })
    expect(await cloneRepo(join(root, 'sumiu'), target, () => undefined)).toMatchObject({ ok: false, message: expect.stringContaining('pasta de projetos') })
  })

  test('apaga só temporários antigos', async () => {
    const old = join(projects, '.cockpit-clone-velho')
    const fresh = join(projects, '.cockpit-clone-novo')
    mkdirSync(old)
    mkdirSync(fresh)
    const twoDaysAgo = Date.now() / 1000 - 2 * 86400
    utimesSync(old, twoDaysAgo, twoDaysAgo)
    await cloneRepo(projects, target, () => undefined)
    expect(existsSync(old)).toBe(false)
    expect(existsSync(fresh)).toBe(true)
  })
})
