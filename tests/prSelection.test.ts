import { pruneSelection } from '../src/renderer/src/prSelection'

test('pruneSelection remove itens que sumiram', () => {
  expect([...pruneSelection(new Set(['a', 'b', 'c']), ['a', 'c', 'd'])]).toEqual(['a', 'c'])
})

test('pruneSelection devolve o mesmo Set se nada sumiu', () => {
  const s = new Set(['a'])
  expect(pruneSelection(s, ['a', 'b'])).toBe(s)
})
