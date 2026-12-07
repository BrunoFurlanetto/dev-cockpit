import { describe, expect, it } from 'vitest'
import type { VaultNoteMeta } from '@shared/ipc'
import { searchNotes, splitFrontmatter, tagsOf } from '../src/main/markdownMeta'

const meta = (path: string): VaultNoteMeta => ({
  path,
  title: path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, ''),
  mtime: 0,
  tags: [],
  projeto: null
})

describe('splitFrontmatter', () => {
  it('separa frontmatter e corpo', () => {
    expect(splitFrontmatter('---\ntitle: x\n---\ncorpo')).toEqual({ fm: { title: 'x' }, body: 'corpo', offset: 3 })
  })

  it('ignora BOM', () => {
    expect(splitFrontmatter('﻿---\ntitle: x\n---\ncorpo')).toEqual({ fm: { title: 'x' }, body: 'corpo', offset: 3 })
  })

  it('sem frontmatter devolve o texto inteiro', () => {
    expect(splitFrontmatter('# Título\ntexto')).toEqual({ fm: {}, body: '# Título\ntexto', offset: 0 })
  })
})

describe('tagsOf', () => {
  it('junta tags do frontmatter e inline', () => {
    const tags = tagsOf({ tags: ['a', '#b'] }, 'texto #c')
    expect(tags).toEqual(expect.arrayContaining(['a', 'b', 'c']))
  })
})

describe('searchNotes', () => {
  const notes = [
    { meta: meta('docs/guia.md'), body: 'veja o readme para começar' },
    { meta: meta('README.md'), body: 'Projeto' }
  ]

  it('título exato vem primeiro', () => {
    expect(searchNotes(notes, 'readme')[0].path).toBe('README.md')
  })

  it('query vazia não busca', () => {
    expect(searchNotes(notes, '  ')).toEqual([])
  })

  it('limita a 30 resultados', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ meta: meta(`n${i}.md`), body: 'alvo' }))
    expect(searchNotes(many, 'alvo')).toHaveLength(30)
  })
})
