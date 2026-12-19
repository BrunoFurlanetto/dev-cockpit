import { archiveRemoved, doneBetween } from '../src/main/todoLog'

const t = (id: string, doneAt: number | null) => ({ id, text: id, done: doneAt !== null, createdAt: 0, doneAt })

test('concluída removida da lista vai para o registro; pendente removida não', () => {
  const log = archiveRemoved('sgo', [t('a', 10), t('b', null), t('c', 20)], [t('c', 20)], [])
  expect(log).toEqual([{ projectId: 'sgo', id: 'a', text: 'a', doneAt: 10 }])
})

test('sem remoção devolve o mesmo registro', () => {
  const log = [{ projectId: 'x', id: 'z', text: 'z', doneAt: 1 }]
  expect(archiveRemoved('sgo', [t('a', 10)], [t('a', 10), t('n', null)], log)).toBe(log)
})

test('resumo junta lista atual e registro dentro do dia', () => {
  const log = [{ projectId: 'sgo', id: 'old', text: 'old', doneAt: 15 }]
  expect(doneBetween({ sgo: [t('a', 10), t('b', null), t('fora', 20)] }, log, 10, 20).map((x) => x.id)).toEqual(['a', 'old'])
})
