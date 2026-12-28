import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, vi } from 'vitest'

const h = vi.hoisted(() => ({ home: '', calls: [] as string[][], reply: (_args: string[]): { code: number | null; stdout: string; stderr: string } => ({ code: 0, stdout: '', stderr: '' }), links: {} as Record<string, string> }))
vi.mock('electron', () => ({ shell: {}, app: {} }))
vi.mock('node:os', async (o) => ({ ...(await o<typeof import('node:os')>()), homedir: () => h.home }))
vi.mock('../src/main/state', () => ({
  getVaultLinks: () => h.links,
  setVaultLink: (id: string, f: string) => void (h.links[id] = f)
}))
vi.mock('../src/main/tool', () => ({
  pythonCommands: () => [{ cmd: 'python', args: [] }],
  gitShell: async () => 'sh',
  runTool: async (_c: string, args: string[]) => {
    h.calls.push(args)
    return h.reply(args)
  }
}))

import { approveSpec, featureDetail, featureList, projectAlerts, projectDraft } from '../src/main/features'
import { markSecret, securityView } from '../src/main/security'
import { hasFeatureList, projectSetup } from '../src/main/setup'
import { startVault, stopVault } from '../src/main/vault'

const SPEC = `---
status: aguardando-aprovacao
ultimo_ca: 1
---
# Exportar

> Baixar em CSV.

## Critérios de aceitação
| ID | Tipo | Critério | Como |
|--|--|--|--|
| CA-01 | auto | Exporta | pytest |

## Fora do escopo
- PDF

## Permissões e acesso
- dono
`
let dir = ''
let cwd = ''
let vault = ''
const spec = 'Dev projects/Meu App/features/exportar/exportar.md'

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cockpit-'))
  h.home = join(dir, 'home')
  vault = join(dir, 'vault')
  cwd = join(dir, 'meu-app')
  const put = (p: string, text: string): void => {
    mkdirSync(join(p, '..'), { recursive: true })
    writeFileSync(p, text)
  }
  put(join(h.home, '.claude/scripts/checar-cobertura.py'), '')
  put(join(h.home, '.protecao-segredos-backup/achados-historico.tsv'), 'projeto\tarquivo\tcommit\ttipo\nmeu-app\ta.py\tabc1234\tjwt\n')
  put(join(vault, spec), SPEC)
  put(join(vault, 'Dev projects/Meu App/features/login/login.md'), SPEC.replace('- PDF', '- SSO'))
  put(join(vault, 'Dev projects/Meu App/features/login/seguranca.md'), '---\ncriticos_abertos: 1\n---\n## Críticos\n- Sem checar dono em a.py:3\n')
  put(join(vault, 'Dev projects/Meu App/rascunho-planejamento.md'), '---\nstatus: em-andamento\nfase_concluida: 2\n---\n')
  put(join(vault, 'Dev projects/Outro/features/x.md'), SPEC)
  mkdirSync(cwd)
  await startVault(vault)
})
afterAll(async () => {
  await stopVault()
  rmSync(dir, { recursive: true, force: true })
})

test('liga pelo nome da pasta e lista só as specs do projeto', async () => {
  const l = await featureList('meu-app', cwd)
  expect(l.link).toMatchObject({ folder: 'Dev projects/Meu App', source: 'name' })
  expect(l.features.map((f) => [f.slug, f.group, f.sub])).toEqual([
    ['exportar', 'waiting', '1 critério'],
    ['login', 'waiting', '1 critério']
  ])
  expect((await featureDetail('meu-app', cwd, 'Dev projects/Outro/features/x.md'))).toBeNull()
})

test('CLAUDE.md do projeto manda na ligação', async () => {
  writeFileSync(join(cwd, 'CLAUDE.md'), '**Path do projeto:** `Dev projects/outro/`')
  expect((await featureList('meu-app', cwd)).link).toMatchObject({ folder: 'Dev projects/Outro', source: 'file' })
  rmSync(join(cwd, 'CLAUDE.md'))
})

test('aprovar: hash velho, spec de outro projeto e recusa do script não passam', async () => {
  const { hash } = (await featureDetail('meu-app', cwd, spec))!
  h.calls = []
  expect((await approveSpec('meu-app', cwd, spec, 'outro')).ok).toBe(false)
  expect((await approveSpec('meu-app', cwd, 'Dev projects/Outro/features/x.md', hash)).ok).toBe(false)
  expect((await approveSpec('meu-app', cwd, '../fora.md', hash)).ok).toBe(false)
  expect(h.calls).toEqual([])
  h.reply = () => ({ code: 1, stdout: 'REPROVADO: motivo', stderr: '' })
  expect(await approveSpec('meu-app', cwd, spec, hash)).toEqual({ ok: false, canceled: false, message: 'motivo' })
  // O cockpit não escreve os campos por conta própria.
  expect(readFileSync(join(vault, spec), 'utf8')).toBe(SPEC)
})

test('aprovar chama o script e confere o que ficou gravado', async () => {
  const { hash } = (await featureDetail('meu-app', cwd, spec))!
  h.calls = []
  h.reply = (args) => {
    writeFileSync(args[args.length - 1], SPEC.replace('status: aguardando-aprovacao', `status: aprovado\naprovado_em: 2026-01-01\naprovacao_hash: "${hash}"`))
    return { code: 0, stdout: 'Aprovada', stderr: '' }
  }
  expect((await approveSpec('meu-app', cwd, spec, hash)).ok).toBe(true)
  expect(h.calls[0].slice(1)).toEqual([join(homedir(), '.claude/scripts/checar-cobertura.py'), 'aprovar', join(vault, spec)])
})

test('avisos da home e rascunho', async () => {
  const p = { id: 'meu-app', path: cwd } as Parameters<typeof projectAlerts>[0][number]
  expect((await projectAlerts([p]))['meu-app']).toMatchObject({ critical: 1, secrets: 1, draft: true })
  expect((await projectDraft('meu-app', cwd))?.current).toBe(2)
})

test('segurança junta feature e histórico; fora do git explica', async () => {
  h.reply = () => ({ code: 128, stdout: '', stderr: 'fatal: detected dubious ownership' })
  const v = await securityView('meu-app', cwd)
  expect(v.findings.map((f) => [f.kind, f.severity])).toEqual([
    ['feature', 'critical'],
    ['history', 'secret']
  ])
  expect(v.protection).toMatchObject({ state: 'unknown' })
  expect(v.protection.message).toContain('dubious ownership')
})

test('marcar achado só acrescenta linhas ao arquivo compartilhado', async () => {
  const file = join(h.home, '.protecao-segredos-backup/situacao-achados.tsv')
  const secret = async (): Promise<{ id: string; secretStatus: string | null }> => (await securityView('meu-app', cwd)).findings.find((f) => f.kind === 'history')!
  const { id } = await secret()
  expect(await markSecret('meu-app', id, 'revoked')).toMatchObject({ ok: true })
  expect((await secret()).secretStatus).toBe('revoked')
  expect((await projectAlerts([{ id: 'meu-app', path: cwd }] as never))['meu-app'].secrets).toBe(0)
  // A skill escreve no mesmo arquivo; vale a última linha.
  const before = readFileSync(file, 'utf8')
  writeFileSync(file, before + 'Meu-App\ta.py\tabc1234\tjwt\tfalso-positivo\t2026-12-27')
  expect((await secret()).secretStatus).toBe('false-positive')
  await markSecret('meu-app', id, 'pending')
  expect((await secret()).secretStatus).toBe('pending')
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n')
  expect(lines).toHaveLength(4)
  expect(lines[1]).toMatch(/^meu-app\ta\.py\tabc1234\tjwt\trevogado\t\d{4}-\d\d-\d\d$/)
  expect(await markSecret('meu-app', 'inexistente', 'revoked')).toMatchObject({ ok: false })
  // Formato desconhecido: mostra pendente, avisa e não escreve por cima.
  writeFileSync(file, 'outro formato\n')
  expect((await securityView('meu-app', cwd)).notices.join()).toContain('situacao-achados.tsv')
  expect(await markSecret('meu-app', id, 'revoked')).toMatchObject({ ok: false })
  expect(readFileSync(file, 'utf8')).toBe('outro formato\n')
  rmSync(file)
})

test('lista "Ao terminar" confere o repositório e o vault de verdade', async () => {
  const done = async (): Promise<boolean[]> => (await projectSetup('meu-app', cwd)).map((s) => s.done)
  // Já há spec no vault; o resto falta.
  expect(await done()).toEqual([false, false, false, false, true])
  expect((await projectSetup('meu-app', cwd))[0].detail).toBe('falta .git, .gitignore, .env.example')
  mkdirSync(join(cwd, '.git'))
  for (const f of ['.gitignore', '.env.example', 'CLAUDE.md']) writeFileSync(join(cwd, f), '')
  const hooks = join(h.home, 'hooks')
  mkdirSync(hooks)
  for (const f of ['pre-commit', 'pre-push']) writeFileSync(join(hooks, f), '')
  const before = h.reply
  h.reply = (args) => ({ code: 0, stdout: args.includes('core.hooksPath') ? hooks : '', stderr: '' })
  expect(await done()).toEqual([true, true, false, true, true])
  h.reply = before
  expect(hasFeatureList('## 📋 Features em ordem\n1. Cadastro — depende de: —')).toBe(true)
  expect(hasFeatureList('## Features em ordem\n1. [feature]\n## Outra\n1. x')).toBe(false)
})
