import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { isIgnoredDocDir, resolveDocPath, walkDocs } from '../src/main/projectDocsCore'
import { _docsEventHandlerForTest, closeProjectDocs, loadDocEntry, openProjectDocs, readDoc, searchDocs } from '../src/main/projectDocs'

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
  await put('README.md', '---\nstatus: x\n---\n# Projeto\ncorpo')
  await put('docs/guia.md', 'guia de uso')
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
    expect(rels(files)).toEqual(['.claude/agents/s.md', '.github/pr.md', 'README.md', 'docs/a.md', 'docs/guia.md'])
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

describe('projectDocs', () => {
  afterEach(() => closeProjectDocs())

  it('indexa, lê e busca os docs do projeto aberto', async () => {
    const idx = await openProjectDocs('p1', root, () => {})
    expect(idx.projectId).toBe('p1')
    expect(idx.truncated).toBe(false)
    expect(idx.notes.map((n) => n.path)).toContain('README.md')
    const note = await readDoc('p1', 'README.md')
    expect(note?.body).toBe('# Projeto\ncorpo')
    expect(note?.bodyLineOffset).toBe(3)
    expect(note?.title).toBe('README')
    expect(searchDocs('p1', 'guia').map((h) => h.path)).toContain('docs/guia.md')
  })

  it('não lê de outro projeto nem arquivo inexistente', async () => {
    await openProjectDocs('p1', root, () => {})
    expect(await readDoc('p2', 'README.md')).toBeNull()
    expect(await readDoc('p1', 'apagado.md')).toBeNull()
    expect(searchDocs('p2', 'guia')).toEqual([])
  })
})

describe('loadDocEntry', () => {
  it('indexa arquivo da raiz', async () => {
    expect((await loadDocEntry(root, join(root, 'docs', 'a.md')))?.meta.path).toBe('docs/a.md')
  })

  it('não indexa arquivo alcançado por junction para fora da raiz', async () => {
    expect(await loadDocEntry(root, join(root, 'docs', 'fora', 'segredo.md'))).toBeNull()
  })
})

describe('projectDocs: troca de projeto e concorrência', () => {
  afterEach(() => closeProjectDocs())

  it('evento atrasado do watcher anterior não mexe no índice do projeto novo', async () => {
    const other = await fs.mkdtemp(join(tmpdir(), 'cockpit-docs2-'))
    try {
      await fs.writeFile(join(other, 'README.md'), '# outro')
      const changes: string[][] = []
      await openProjectDocs('p1', root, () => {})
      const stale = _docsEventHandlerForTest()!
      await openProjectDocs('p2', other, (c) => changes.push(c.paths))
      await stale(join(root, 'README.md'), true)
      await new Promise((r) => setTimeout(r, 400))
      const idx = await openProjectDocs('p2', other, () => {})
      expect(idx.notes.map((n) => n.path)).toContain('README.md')
      expect(changes).toEqual([])
    } finally {
      await closeProjectDocs()
      await fs.rm(other, { recursive: true, force: true })
    }
  })

  it('troca rápida de projeto: o último pedido vence e só ele fica ativo', async () => {
    const other = await fs.mkdtemp(join(tmpdir(), 'cockpit-docs3-'))
    try {
      await fs.writeFile(join(other, 'OUTRO.md'), '# outro')
      const pa = openProjectDocs('p1', root, () => {})
      const pb = openProjectDocs('p2', other, () => {})
      await Promise.all([pa, pb])
      expect(await readDoc('p2', 'OUTRO.md')).not.toBeNull()
      expect(await readDoc('p1', 'README.md')).toBeNull()
      expect(searchDocs('p2', 'outro').map((h) => h.path)).toEqual(['OUTRO.md'])
    } finally {
      await closeProjectDocs()
      await fs.rm(other, { recursive: true, force: true })
    }
  })

  it('duas aberturas simultâneas do mesmo projeto devolvem o índice completo', async () => {
    // A segunda chega enquanto a primeira ainda varre a pasta.
    const pa = openProjectDocs('p1', root, () => {})
    await new Promise((r) => setImmediate(r))
    const pb = openProjectDocs('p1', root, () => {})
    expect(pb).toBe(pa)
    const [a, b] = await Promise.all([pa, pb])
    expect(a.notes.map((n) => n.path)).toContain('README.md')
    expect(b.notes.map((n) => n.path)).toContain('README.md')
  })
})
