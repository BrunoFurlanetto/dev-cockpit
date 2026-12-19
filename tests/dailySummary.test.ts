import { dailyMarkdown, DEFAULT_DAILY_DIR, mergeDailyFile, sanitizeDailyDir, type DailySummary } from '@shared/dailySummary'

const s: DailySummary = {
  day: '2026-12-19',
  seconds: 5400,
  pomodoros: 2,
  done: 1,
  commits: 1,
  failed: [],
  projects: [
    {
      id: 'sgo',
      seconds: 5400,
      pomodoros: 2,
      done: [{ id: 't', text: 'corrigir <!-- /cockpit:resumo --> login', doneAt: 1 }],
      commits: [{ hash: 'abc1234', subject: 'fix(auth): expiração', author: 'Lucas Mendes' }]
    }
  ]
}

test('markdown do dia', () => {
  const md = dailyMarkdown(s)
  expect(md).toContain('## Resumo de 19/12/2026')
  expect(md).toContain('1h30 no cockpit · 2 pomodoros · 1 tarefa concluída · 1 commit')
  expect(md).toContain('### sgo (1h30, 2 pomodoros)')
  expect(md).toContain('- `abc1234` fix(auth): expiração (Lucas Mendes)')
  expect(md).not.toContain('<!--')
  expect(dailyMarkdown({ ...s, projects: [] })).toContain('Nenhuma atividade registrada.')
})

test('salvar de novo troca só o bloco do cockpit', () => {
  const first = mergeDailyFile(null, 'v1')
  const edited = `# Meu dia\n\n${first}\nanotação minha\n`
  const second = mergeDailyFile(edited, 'v2')
  expect(second).toBe(edited.replace('v1', 'v2'))
})

test('arquivo sem marcadores recebe o bloco no fim, com a mesma quebra de linha', () => {
  const r = mergeDailyFile('texto\r\n', 'a\nb')
  expect(r.startsWith('texto\r\n\r\n<!-- cockpit:resumo -->\r\na\r\nb\r\n')).toBe(true)
})

test('pasta do resumo nunca sai do vault', () => {
  expect(sanitizeDailyDir('Diário\\2026')).toBe('Diário/2026')
  for (const bad of ['', '../fora', 'a/../b', '.obsidian/x']) expect(sanitizeDailyDir(bad)).toBe(DEFAULT_DAILY_DIR)
  expect(sanitizeDailyDir('C:/x')).toBe('C/x')
})
