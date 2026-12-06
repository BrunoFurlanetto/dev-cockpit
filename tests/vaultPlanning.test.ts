import { isActivePlanning } from '../src/shared/vaultPlanning'

test('status em-planejamento conta como planejamento ativo', () => {
  expect(isActivePlanning('em-planejamento', 'SGO/features/mapa/mapa.md')).toBe(true)
})

test('aceita variações de caixa, espaço e acento', () => {
  expect(isActivePlanning('Em Planejamento', 'a.md')).toBe(true)
  expect(isActivePlanning(' em_planejamento ', 'a.md')).toBe(true)
})

test('outros status e status ausente não contam', () => {
  expect(isActivePlanning('pendente', 'a.md')).toBe(false)
  expect(isActivePlanning('concluido', 'a.md')).toBe(false)
  expect(isActivePlanning(undefined, 'a.md')).toBe(false)
  expect(isActivePlanning(42, 'a.md')).toBe(false)
})

test('notas em pastas de arquivo não contam', () => {
  expect(isActivePlanning('em-planejamento', 'p/features/Arquivados/x/y.md')).toBe(false)
  expect(isActivePlanning('em-planejamento', 'p/features/archive/x.md')).toBe(false)
})
