import { parseDraft } from '../src/main/draftCore'
import { currentLimits, mergeLimits, NO_LIMITS, parseLimits } from '../src/shared/limits'

test('rascunho: fases, respostas e pontos abertos', () => {
  const d = parseDraft(
    'p.md',
    '# Rascunho\n\n## Fase 1 — Por quê\n- **Problema:** planilha manual\n- Quem sofre: o dono\n\n## Fase em aberto\nusuários internos\n\n## ⚠️ CONFIRMAR\n- prazo\n- nenhum\n',
    { status: 'em-andamento', fase_concluida: '1', atualizado: '2026-01-02' }
  )
  expect(d.phases.map((p) => p.state)).toEqual(['approved', 'current', 'next', 'next', 'next', 'next'])
  expect(d.phases[0].answers).toEqual([
    { q: 'Problema', a: 'planilha manual' },
    { q: 'Quem sofre', a: 'o dono' }
  ])
  expect(d.phases[1].answers).toEqual([{ q: '', a: 'usuários internos' }])
  expect(d.confirm).toEqual(['prazo'])
  expect(d).toMatchObject({ current: 1, done: false })
})

test('rascunho concluído ou sem fase', () => {
  expect(parseDraft('p', '', { status: 'concluido', fase_concluida: '6' }).phases.every((p) => p.state === 'approved')).toBe(true)
  expect(parseDraft('p', '', {}).current).toBe(0)
})

test('limites: lê, junta sessões e descarta janela vencida', () => {
  const at = (used: number, resets: number): unknown => ({ rate_limits: { five_hour: { used_percentage: used, resets_at: resets } } })
  expect(parseLimits({})).toEqual(NO_LIMITS)
  expect(parseLimits({ rate_limits: { five_hour: { used_percentage: 'x' } } })).toEqual(NO_LIMITS)
  const a = parseLimits(at(40, 1000))
  expect(a.fiveHour).toEqual({ used: 40, resetsAt: 1_000_000 })
  // Sessão parada, com número velho da mesma janela.
  expect(mergeLimits(a, parseLimits(at(10, 1000))).fiveHour?.used).toBe(40)
  expect(mergeLimits(a, parseLimits(at(5, 9000))).fiveHour?.used).toBe(5)
  expect(currentLimits(a, 2_000_000)).toEqual(NO_LIMITS)
})
