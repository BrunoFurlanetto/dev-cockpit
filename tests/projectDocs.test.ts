import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { isIgnoredDocDir, resolveDocPath, walkDocs } from '../src/main/projectDocsCore'

let root = ''
let outside = ''
let symlinkOk = false

async function put(rel: string, text = '# x'): Promise<void> {
  const abs = join(root, rel)
  await fs.mkdir(join(abs, '..'), { recursive: true })
  await fs.writeFile(abs, text)
}

beforeAll(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'cockpit-docs-'))
  outside = await fs.mkdtemp(join(tmpdir(), 'cockpit-fora-'))
  await fs.writeFile(join(outside, 'segredo.md'), 'segredo')
  for (const f of [
    'README.md',
    'docs/a.md',
    'node_modules/x.md',
    'dist/y.md',
    '.git/z.md',
    '.claude/agents/s.md',
    '.github/pr.md',
    '.vscode/n.md',
    'src/code.ts'
  ])
    await put(f)
  try {
    await fs.symlink(join(outside, 'segredo.md'), join(root, 'docs', 'link.md'), 'file')
    symlinkOk = true
  } catch {
    symlinkOk = false
  }
  // Junction de pasta: permitida no Windows sem privilégio de admin.
  await fs.symlink(outside, join(root, 'docs', 'fora'), 'junction')
})

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(outside, { recursive: true, force: true })
})

const rels = (files: string[]): string[] => files.map((f) => relative(root, f).split(sep).join('/')).sort()

describe('isIgnoredDocDir', () => {
  it.each(['node_modules', '.git', 'dist', 'out', 'build', 'coverage', '.venv', 'venv', '__pycache__', '.next', '.turbo', '.vscode'])(
    'ignora %s',
    (d) => expect(isIgnoredDocDir(d)).toBe(true)
  )
  it.each(['.claude', '.github', 'docs', 'src'])('mantém %s', (d) => expect(isIgnoredDocDir(d)).toBe(false))
})

describe('walkDocs', () => {
  it('lista só .md fora dos diretórios ignorados', async () => {
    const { files, truncated } = await walkDocs(root)
    expect(rels(files)).toEqual(['.claude/agents/s.md', '.github/pr.md', 'README.md', 'docs/a.md'])
    expect(truncated).toBe(false)
  })

  it('respeita o teto de arquivos', async () => {
    const { files, truncated } = await walkDocs(root, 2)
    expect(files).toHaveLength(2)
    expect(truncated).toBe(true)
  })
})

describe('resolveDocPath', () => {
  it('resolve caminho válido', async () => {
    expect(await resolveDocPath(root, 'docs/a.md')).toBe(await fs.realpath(join(root, 'docs', 'a.md')))
  })

  it.each(['../fora.md', 'docs\\a.md', 'src/code.ts', 'C:/x.md', '/README.md', 'nao-existe.md', 'docs//a.md'])(
    'rejeita %s',
    async (rel) => expect(await resolveDocPath(root, rel)).toBeNull()
  )

  it('rejeita symlink para fora da raiz', async () => {
    if (!symlinkOk) return
    expect(await resolveDocPath(root, 'docs/link.md')).toBeNull()
    expect(rels((await walkDocs(root)).files)).not.toContain('docs/link.md')
  })

  it('rejeita junction de pasta apontando para fora da raiz', async () => {
    expect(await resolveDocPath(root, 'docs/fora/segredo.md')).toBeNull()
    expect(rels((await walkDocs(root)).files)).not.toContain('docs/fora/segredo.md')
  })
})
