import { approvalHash, coverText, criteriaOf, featureSteps, findSpecs, headline, implementationStarted, mergeCriteria, parseCoverage, parseStage, rawFrontmatter, readyToClose, sidePath, specState, stagesOf, vaultPathFrom } from '../src/main/specCore'

const BODY = `# Exportar relatório

> Baixar as horas em CSV.

## Critérios de aceitação

| ID | Tipo | Critério | Como verificar |
|----|------|----------|----------------|
| CA-01 | auto | Exporta \\| separa | pytest |
| CA-02 | manual | Abre no Excel | abrir |
| CA-03 | removido | Antigo | — |

## Fora do escopo

- PDF

## Permissões e acesso

- Só o dono
`
const PATH = 'Dev projects/X/features/exportar/exportar.md'
const base = { ultimo_ca: '3', status: 'aguardando-aprovacao' }

test('frontmatter fica como texto (hash só de dígitos não vira número)', () => {
  expect(rawFrontmatter('---\naprovacao_hash: "0012345678901234"\naprovado_em: 2026-01-02\n---\n# x')).toEqual({
    aprovacao_hash: '0012345678901234',
    aprovado_em: '2026-01-02'
  })
  expect(rawFrontmatter('# sem frontmatter')).toEqual({})
})

test('critérios respeitam o pipe escapado', () => {
  expect(criteriaOf(BODY).map((c) => [c.id, c.type, c.text])).toEqual([
    ['CA-01', 'auto', 'Exporta \\| separa'],
    ['CA-02', 'manual', 'Abre no Excel'],
    ['CA-03', 'removido', 'Antigo']
  ])
})

test('spec completa sem aprovação espera por você', () => {
  const s = specState(PATH, BODY, base)
  expect(s).toMatchObject({ group: 'waiting', canApprove: true, canImplement: false, problems: [], legacy: false })
})

test('aprovada com hash certo pode ser implementada', () => {
  const s = specState(PATH, BODY, { ...base, status: 'aprovado', aprovado_em: '2026-01-02', aprovacao_hash: approvalHash(BODY) })
  expect(s).toMatchObject({ group: 'approved', canImplement: true, canApprove: false, changedAfterApproval: false })
})

test('spec alterada depois da aprovação volta a esperar e não pode ser implementada', () => {
  const fm = { ...base, status: 'em-andamento', aprovado_em: '2026-01-02', aprovacao_hash: approvalHash(BODY) }
  const s = specState(PATH, BODY.replace('- PDF', '- PDF e XLS'), fm)
  expect(s).toMatchObject({ group: 'waiting', canImplement: false, changedAfterApproval: true })
})

test('hash igual ao do checar-cobertura.py', () => {
  // Valor gerado pelo script; se mudar, a aprovação deixa de bater.
  expect(approvalHash(BODY)).toBe('0db86797ed36b0f4')
})

test('hash ignora espaços e separadores de tabela', () => {
  expect(approvalHash(BODY.replace('| CA-01 | auto |', '|  CA-01  |auto|'))).toBe(approvalHash(BODY))
})

test('problemas de estrutura impedem a aprovação', () => {
  const s = specState(PATH, BODY.replace('## Fora do escopo', '## Notas'), { ...base, ultimo_ca: '2' })
  expect(s.canApprove).toBe(false)
  expect(s.problems).toEqual(['falta a seção "Fora do escopo"', 'existe ID acima de "ultimo_ca"'])
})

test('formato antigo é agrupado pelo status e nunca é aprovável', () => {
  const st = (status: string, path = PATH): string => specState(path, '# x', { status }).group
  expect(specState(PATH, '# x', { status: 'pendente' })).toMatchObject({ legacy: true, canApprove: false, canImplement: false })
  expect([st('em-planejamento'), st('em-andamento'), st('concluida-pendente-deploy'), st('mergeado-released')]).toEqual(['planning', 'progress', 'archived', 'archived'])
  expect(st('em-andamento', 'Dev projects/X/features/_arquivo/a.md')).toBe('archived')
  expect(specState(PATH, '# x', { status: 'em-andamento', fluxo: 'antigo', liberado_em: '2026-01-01' }).canImplement).toBe(true)
})

test('acha specs em pasta, soltas e arquivadas; ignora notas de apoio', () => {
  const f = (p: string, tipo = ''): { path: string; tipo: string } => ({ path: `V/P/features/${p}`, tipo })
  const got = findSpecs('V/P', [
    f('a/a.md'),
    f('a/seguranca.md'),
    f('a/cobertura.md'),
    f('a/pr.md'),
    f('a/agentes/dev.md', 'nota-agente'),
    f('b.md'),
    f('b.seguranca.md'),
    f('Arquivados/c/c.md'),
    f('d/plano.md', 'planejamento'),
    { path: 'V/P/memory.md', tipo: '' }
  ])
  expect(got.map((x) => x.slug)).toEqual(['a', 'b', 'c', 'plano'])
})

test('nota de segurança: ao lado no formato novo, com prefixo na spec solta', () => {
  expect(sidePath('V/features/a/a.md', 'seguranca')).toBe('V/features/a/seguranca.md')
  expect(sidePath('V/features/b.md', 'seguranca')).toBe('V/features/b.seguranca.md')
})

test('cobertura: o pior resultado do critério vale', () => {
  const cov = parseCoverage(
    '| CA | Tipo | Teste | Resultado |\n|--|--|--|--|\n| CA-01 | auto | t.py::a | passou |\n| CA-01 | auto | t.py::b | falhou |\n| CA-02 | manual | — | manual |\n\n## Avisos\n\n- teste sem critério\n',
    { commit: 'abc' }
  )
  const list = mergeCriteria(BODY, cov)
  expect(list.map((c) => c.result)).toEqual(['failed', 'manual'])
  expect(coverText(list, cov)).toBe('1 de 1 automáticos cobertos')
  expect(cov.warnings).toEqual(['teste sem critério'])
  expect(coverText(mergeCriteria(BODY, null), null)).toBe('1 automático, 1 manual')
})

test('feature em etapas: critério de outra etapa não aparece como coberto nem aprovado', () => {
  const body = BODY.replace('| CA-03 | removido | Antigo | — |', '| CA-03 | auto | Avisa | pytest |\n| CA-04 | auto | Envia | pytest |')
  const stages = stagesOf(PATH, [
    { path: 'Dev projects/X/features/exportar/exportar-etapa-1.md', raw: '## CAs desta etapa\n\nCA-01, CA-04 — ver spec.\n\n## Outra\nCA-03' },
    { path: 'Dev projects/X/features/exportar/exportar-etapa-2.md', raw: '## CAs desta etapa\nCA-02, CA-03' },
    { path: 'Dev projects/X/features/outra/outra-etapa-3.md', raw: '## CAs desta etapa\nCA-01' }
  ])
  expect(stages).toEqual({ 'CA-01': 1, 'CA-04': 1, 'CA-02': 2, 'CA-03': 2 })

  const cov = parseCoverage('| CA-01 | auto | t::a | passou |\n| CA-02 | manual | — | outra etapa |\n| CA-03 | auto | — | outra etapa |\n| CA-04 | auto | t::d | outra etapa: passou em abc12345 |', {})
  const list = mergeCriteria(body, cov, stages)
  expect(list.map((c) => [c.result, c.stage])).toEqual([['passed', 1], ['other', 2], ['other', 2], ['other', 1]])
  expect(list.map((c) => c.how)).toEqual(['t::a', 'abrir', 'pytest', 't::d · passou em abc12345'])
  expect(coverText(list, cov)).toBe('2 de 3 automáticos cobertos')
  expect(featureSteps({ group: 'progress', canImplement: true }, list, cov, 0).slice(3).map((s) => s.state)).toEqual(['current', 'pending', 'done', 'pending', 'pending'])
  // Falha de outra etapa continua à vista.
  expect(mergeCriteria(body, parseCoverage('| CA-01 | auto | t::a | outra etapa: falhou em abc12345 |', {}))[0].result).toBe('failed')
})

test('etapas: crítico aberto segura a segurança e o PR', () => {
  const cov = parseCoverage('| CA-01 | auto | t | passou |', {})
  const list = mergeCriteria(BODY, cov)
  const st = (n: number | null): string[] => featureSteps({ group: 'progress', canImplement: true }, list, cov, n).map((s) => s.state)
  expect(st(1)).toEqual(['done', 'done', 'done', 'done', 'done', 'blocked', 'pending', 'pending'])
  expect(st(0)[6]).toBe('current')
  expect(featureSteps({ group: 'progress', canImplement: true }, list, null, null)[2].state).toBe('unknown')
})

test('título e objetivo', () => {
  expect(headline(BODY, 'x')).toEqual({ title: 'Exportar relatório', goal: 'Baixar as horas em CSV.' })
})

test('path do vault no CLAUDE.md; recusa caminho que escapa', () => {
  expect(vaultPathFrom('**Path do projeto:** `Dev projects/Loja/`')).toBe('Dev projects/Loja')
  expect(vaultPathFrom('**Path do projeto:** a definir')).toBeNull()
  expect(vaultPathFrom('**Path do projeto:** ../fora')).toBeNull()
  expect(vaultPathFrom('**Path do projeto:** C:/fora')).toBeNull()
})

test('implementação iniciada vale pelo status ou pela etapa gravada', () => {
  const stage = parseStage({ etapa: 'contratos', situacao: 'em-andamento' })
  expect(implementationStarted('approved', null)).toBe(false)
  expect(implementationStarted('approved', stage)).toBe(true)
  expect(implementationStarted('progress', null)).toBe(true)
  // Spec mudou no meio do caminho: volta a pedir aprovação.
  expect(implementationStarted('waiting', stage)).toBe(false)
})

test('etapa gravada pelo orquestrador vale mais que a dedução', () => {
  const steps = (etapa: string, situacao: string, group: 'approved' | 'progress' | 'waiting' = 'progress', critical: number | null = null): string[] =>
    featureSteps({ group, canImplement: true }, [], null, critical, parseStage({ etapa, situacao, atualizado: '2026-12-26T22:40' })).map((s) => s.state)
  expect(steps('codigo', 'em-andamento')).toEqual(['done', 'done', 'current', 'pending', 'pending', 'pending', 'pending', 'pending'])
  expect(steps('contratos', 'aguardando-bruno', 'approved')[1]).toBe('waiting')
  expect(steps('testes', 'bloqueada')[3]).toBe('blocked')
  // Correção recomeçou, mas o crítico segue em aberto.
  expect(steps('codigo', 'em-andamento', 'progress', 1)[5]).toBe('blocked')
  // Spec esperando aprovação: a etapa gravada antes não conta.
  expect(steps('revisao', 'em-andamento', 'waiting')).toEqual(['current', 'pending', 'pending', 'pending', 'pending', 'pending', 'pending', 'pending'])
  expect(parseStage({ etapa: 'deploy', situacao: 'em-andamento' })).toBeNull()
  expect(parseStage({ etapa: 'codigo', situacao: 'constructor' })).toBeNull()
  expect(parseStage({ etapa: 'codigo', situacao: 'bloqueada', atualizado: 'ontem' })?.at).toBeNull()
})

test('encerramento: só com o PR da feature inteira esperando você', () => {
  const at = (etapa: string, situacao = 'em-andamento'): ReturnType<typeof parseStage> => parseStage({ etapa, situacao })
  const cov = parseCoverage('| CA-01 | auto | t | passou |', {})
  const list = mergeCriteria(BODY, cov)
  const p = { group: 'progress', canImplement: true } as const
  expect(readyToClose(p, list, cov, 0, at('revisao', 'aguardando-bruno'))).toBe(true)
  expect(readyToClose(p, list, cov, 0, null)).toBe(true)
  // PR ainda sendo aberto, correção em curso, encerramento em curso, crítico, spec alterada e arquivada.
  expect(readyToClose(p, list, cov, 0, at('revisao'))).toBe(false)
  expect(readyToClose(p, list, cov, 0, at('codigo', 'aguardando-bruno'))).toBe(false)
  expect(readyToClose(p, list, cov, 0, at('encerramento'))).toBe(false)
  expect(readyToClose(p, list, cov, 1, at('revisao', 'aguardando-bruno'))).toBe(false)
  for (const group of ['waiting', 'archived'] as const) expect(readyToClose({ ...p, group }, list, cov, 0, at('revisao', 'aguardando-bruno'))).toBe(false)
  // PR de uma etapa: há critério que só passa em outra.
  const part = parseCoverage('| CA-01 | auto | t | outra etapa |', {})
  expect(readyToClose(p, mergeCriteria(BODY, part), part, 0, at('revisao', 'aguardando-bruno'))).toBe(false)
  expect(featureSteps(p, list, cov, 0, at('encerramento')).at(-1)).toEqual({ label: 'Encerramento', who: 'Orquestrador', state: 'current' })
  expect(featureSteps({ ...p, group: 'archived' }, list, cov, 0).every((s) => s.state === 'done')).toBe(true)
})
