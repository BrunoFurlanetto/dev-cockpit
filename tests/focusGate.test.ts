import { FocusGate, heldProjects, mergeHeld, type HeldNotice } from '@shared/focusGate'

const n = (project: string, sid: string): HeldNotice => ({ project, title: `Claude · ${project}`, body: 'Terminou.', tag: `${project}::${sid}` })

test('guarda uma por sessão e esvazia ao liberar', () => {
  const g = new FocusGate()
  g.hold(n('SGO', '1'))
  g.hold(n('SGO', '1'))
  g.hold(n('Crivo', '2'))
  expect(g.release(() => true)).toHaveLength(2)
  expect(g.release(() => true)).toEqual([])
})

test('sessão que já não espera é descartada', () => {
  const g = new FocusGate()
  g.hold(n('SGO', '1'))
  g.hold(n('Crivo', '2'))
  expect(g.release((t) => t !== 'SGO::1').map((x) => x.project)).toEqual(['Crivo'])
})

test('junta numa notificação só', () => {
  expect(mergeHeld([])).toBeNull()
  expect(mergeHeld([n('SGO', '1')])?.title).toBe('Claude · SGO')
  const m = mergeHeld([n('SGO', '1'), n('SGO', '3'), n('Crivo', '2')])
  expect(m).toEqual({ title: '3 sessões do Claude esperando você', body: 'SGO (2), Crivo', tag: 'Crivo::2' })
  expect(heldProjects([n('A', '1')])).toBe('A')
})
