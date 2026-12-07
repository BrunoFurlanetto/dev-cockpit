import { describe, expect, it } from 'vitest'
import { decodeLinkTarget, resolveRelativeMd } from '../src/shared/mdLinks'

const paths = ['README.md', 'docs/a.md', 'docs/sub/b.md', 'docs/meu doc.md']

describe('resolveRelativeMd', () => {
  it.each([
    ['docs/sub/b.md', '../a.md', 'docs/a.md'],
    ['docs/a.md', 'sub/b.md#topo', 'docs/sub/b.md'],
    ['docs/a.md', './sub/b.md', 'docs/sub/b.md'],
    ['docs/a.md', '/README.md', 'README.md'],
    ['docs/a.md', 'meu doc.md', 'docs/meu doc.md'],
    ['README.md', 'docs/A.MD', 'docs/a.md'],
    ['docs/sub/b.md', '..\\a.md', 'docs/a.md']
  ])('de %s, %s → %s', (from, target, expected) => {
    expect(resolveRelativeMd(paths, from, target)).toBe(expected)
  })

  it.each([
    ['README.md', '../fora.md'],
    ['README.md', 'docs/nao-existe.md'],
    ['README.md', 'docs/a.txt'],
  ])('de %s, %s → null', (from, target) => {
    expect(resolveRelativeMd(paths, from, target)).toBeNull()
  })

  it('sem nota atual não resolve', () => {
    expect(resolveRelativeMd(paths, null, 'x.md')).toBeNull()
  })
})

describe('decodeLinkTarget', () => {
  it('decodifica e remove a âncora', () => {
    expect(decodeLinkTarget('meu%20doc.md#topo')).toBe('meu doc.md')
  })

  it('% inválido não lança: devolve null', () => {
    expect(decodeLinkTarget('100%.md')).toBeNull()
    expect(decodeLinkTarget('%E0%A4%A.md')).toBeNull()
  })

  it('decodifica uma vez só', () => {
    expect(decodeLinkTarget('a%2520b.md')).toBe('a%20b.md')
    expect(resolveRelativeMd(['a%20b.md'], 'x.md', decodeLinkTarget('a%2520b.md')!)).toBe('a%20b.md')
  })
})
