import { historyFindings, historyId, historyProject, maskSecrets, parseGitleaks, parseHistoryTsv, parseReport, parseStatusTsv, statusRow } from '../src/main/securityCore'

const FAKE = ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_')

test('relatório: seções por severidade viram achados', () => {
  const r = parseReport('exportar', 'f/seguranca.md', '# Segurança\n\n## Críticos\n\n- Sem checar dono em `app/views.py:42`\n\n## Médios\n\n### Limite de linhas\n\nArquivo grande trava.\n- usar paginação\n\n## Baixos\n\nNenhum.\n', { criticos_abertos: '1' })
  expect(r.critical).toBe(1)
  expect(r.findings.map((f) => [f.severity, f.title, f.file, f.line])).toEqual([
    ['critical', 'Sem checar dono em app/views.py:42', 'app/views.py', 42],
    ['medium', 'Limite de linhas', null, null]
  ])
  expect(r.findings[1].detail).toContain('usar paginação')
})

test('relatório: tabela com coluna de severidade', () => {
  const r = parseReport('x', 'p', '| # | Severidade | Achado | Arquivo |\n|--|--|--|--|\n| 1 | Alta | SQL montado à mão | db.py:7 |\n| 2 | Baixa | Log verboso | log.py |', { criticos_abertos: '0' })
  expect(r.findings.map((f) => [f.severity, f.title, f.file])).toEqual([
    ['high', 'SQL montado à mão', 'db.py'],
    ['low', 'Log verboso', 'log.py']
  ])
})

test('relatório em formato desconhecido: vale a contagem do frontmatter', () => {
  const r = parseReport('x', 'p', 'Texto corrido.', { criticos_abertos: '2' })
  expect(r.findings).toHaveLength(1)
  expect(r.findings[0]).toMatchObject({ severity: 'critical', title: '2 críticos abertos no relatório' })
  expect(parseReport('x', 'p', 'Texto.', {})).toEqual({ findings: [], critical: null })
})

test('crítico citado com contagem zero aparece como resolvido', () => {
  expect(parseReport('x', 'p', '## Críticos\n- IDOR', { criticos_abertos: '0' }).findings[0].resolved).toBe(true)
})

test('valor de segredo nunca sai do relatório', () => {
  const r = parseReport('x', 'p', `## Críticos\n- Token ${FAKE} em a.py:3\n  senha = "abc12345xyz"\n\`\`\`\nKEY=${FAKE}\n\`\`\``, { criticos_abertos: '1' })
  const all = JSON.stringify(r)
  expect(all).not.toContain(FAKE)
  expect(all).not.toContain('abc12345xyz')
  expect(maskSecrets('postgres://u:s3nh4forte@host/db')).toBe('postgres://u:[oculto]@host/db')
  expect(maskSecrets('commit a6709ad em src/main/index.ts')).toBe('commit a6709ad em src/main/index.ts')
})

test('TSV do histórico: colunas extras são ignoradas', () => {
  const rows = parseHistoryTsv(`projeto\tarquivo\tcommit\ttipo\tvalor\nLOJA\ta/.env\tabc1234\tarquivo-env\t${FAKE}\n`)
  expect(rows).toEqual([{ project: 'LOJA', file: 'a/.env', commit: 'abc1234', type: 'arquivo-env', line: null }])
  expect(parseHistoryTsv('outra coisa')).toBeNull()
})

test('gitleaks: Secret e Match são descartados e o id bate com o do TSV', () => {
  const items = parseGitleaks(JSON.stringify([{ File: 'a.py', RuleID: 'jwt', Commit: 'abc1234ffff', StartLine: 9, Secret: FAKE, Match: FAKE }]), 'LOJA')
  expect(JSON.stringify(items)).not.toContain(FAKE)
  const tsv = { project: 'loja', file: 'a.py', commit: 'abc1234', type: 'jwt', line: null }
  expect(historyId(items[0])).toBe(historyId(tsv))
  const f = historyFindings([tsv, ...items], { [historyId(tsv)]: { status: 'revoked' } })
  expect(f).toHaveLength(1)
  expect(f[0]).toMatchObject({ line: 9, secretStatus: 'revoked', resolved: true, origin: 'abc1234' })
})

test('projeto do histórico: primeira pasta, sem caixa', () => {
  expect(historyProject('notas\\MeuVault')).toBe('notas')
})

test('situação dos achados: lê, ignora linha torta e recusa campo que quebra o TSV', () => {
  const head = 'projeto\tarquivo\tcommit\ttipo\tsituacao\tdata\n'
  const r = parseStatusTsv(head + 'a\tx.py\tabc12345\tjwt\trevogado\t2026-12-26\na\tx.py\nb\ty\tc\tjwt\trevogada\t2026-12-26\n')
  expect(r?.map((x) => [x.item.project, x.status])).toEqual([['a', 'revoked'], ['b', 'pending']])
  expect(parseStatusTsv('outra\tcoisa\n')).toBeNull()
  expect(parseStatusTsv('')).toEqual([])
  const item = { project: 'a', file: 'x.py', commit: 'abc1234567890', type: 'jwt', line: 3 }
  expect(statusRow(item, 'false-positive', '2026-12-26')).toBe('a\tx.py\tabc12345\tjwt\tfalso-positivo\t2026-12-26\n')
  expect(statusRow({ ...item, file: 'x\ty' }, 'revoked', '2026-12-26')).toBeNull()
})
