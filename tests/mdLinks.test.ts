import { describe, expect, it } from 'vitest'
import { resolveRelativeMd } from '../src/shared/mdLinks'

const paths = ['README.md', 'docs/a.md', 'docs/sub/b.md', 'docs/meu doc.md']

describe('resolveRelativeMd', () => {
  it.each([
    ['docs/sub/b.md', '../a.md', 'docs/a.md'],
    ['docs/a.md', 'sub/b.md#topo', 'docs/sub/b.md'],
    ['docs/a.md', './sub/b.md', 'docs/sub/b.md'],
    ['docs/a.md', '/README.md', 'README.md'],
    ['docs/a.md', 'meu%20doc.md', 'docs/meu doc.md'],
    ['README.md', 'docs/A.MD', 'docs/a.md'],
    ['docs/sub/b.md', '..\\a.md', 'docs/a.md']
  ])('de %s, %s → %s', (from, target, expected) => {
    expect(resolveRelativeMd(paths, from, target)).toBe(expected)
  })

  it.each([
    ['README.md', '../fora.md'],
    ['README.md', 'docs/nao-existe.md'],
    ['README.md', 'docs/a.txt'],
    ['README.md', '%E0%A4%A.md']
  ])('de %s, %s → null', (from, target) => {
    expect(resolveRelativeMd(paths, from, target)).toBeNull()
  })

  it('sem nota atual não resolve', () => {
    expect(resolveRelativeMd(paths, null, 'x.md')).toBeNull()
  })
})
