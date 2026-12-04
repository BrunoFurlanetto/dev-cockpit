import { vi } from 'vitest'
import { addExcludeLine, mcpConfigJson, psQuote } from '../src/main/codegraphCore'

vi.mock('electron', () => ({ app: { getPath: () => 'C:\tmp' } }))
const mcpPath = vi.fn<(cwd: string) => string | null>()
vi.mock('../src/main/codegraph', () => ({ mcpConfigPathFor: (cwd: string) => mcpPath(cwd) }))

test('addExcludeLine acrescenta uma vez, preservando final de linha', () => {
  expect(addExcludeLine('# x\n', '.codegraph/')).toBe('# x\n.codegraph/\n')
  expect(addExcludeLine('a\r\n.codegraph/\r\n', '.codegraph/')).toBeNull()
  expect(addExcludeLine('', '.codegraph/')).toBe('.codegraph/\n')
  expect(addExcludeLine('# x', '.codegraph/')).toBe('# x\n.codegraph/\n')
  expect(addExcludeLine('# x\r\n', '.codegraph/')).toBe('# x\r\n.codegraph/\r\n')
})

test('mcpConfigJson', () => {
  expect(JSON.parse(mcpConfigJson('codegraph'))).toEqual({
    mcpServers: { codegraph: { command: 'codegraph', args: ['serve', '--mcp'] } }
  })
})

test('psQuote dobra apóstrofo e aspas tipográficas, mantém barras e espaços', () => {
  expect(psQuote(String.raw`C:\Users\O'Neil\App Data\m.json`)).toBe(String.raw`'C:\Users\O''Neil\App Data\m.json'`)
  expect(psQuote(String.raw`C:\Users\D‘Ávila’s\‚x‛\m.json`)).toBe(String.raw`'C:\Users\D‘‘Ávila’’s\‚‚x‛‛\m.json'`)
})

test('claudeArgs injeta --mcp-config só com índice pronto, nunca strict', async () => {
  const { claudeArgs } = await import('../src/main/claudeHooks')
  const id = '12345678-1234-1234-1234-123456789abc'
  mcpPath.mockReturnValue("C:\Users\O'Neil\cockpit-mcp.json")
  const withGraph = claudeArgs(id, false, 'C:\proj')
  expect(withGraph).toContain(" --mcp-config 'C:\Users\O''Neil\cockpit-mcp.json'")
  expect(withGraph).not.toContain('--strict-mcp-config')
  mcpPath.mockReturnValue(null)
  expect(claudeArgs(id, false, 'C:\proj')).not.toContain('--mcp-config')
})

test('mcpConfigJson no Windows passa por cmd /c (shim .cmd do npm)', () => {
  expect(JSON.parse(mcpConfigJson('cmd', ['/c', 'codegraph']))).toEqual({
    mcpServers: { codegraph: { command: 'cmd', args: ['/c', 'codegraph', 'serve', '--mcp'] } }
  })
})

test('indexPlan: sem pasta → init -y; pasta sem marcador (init interrompido) → index; com marcador → pronto', async () => {
  const { indexPlan } = await import('../src/main/codegraphCore')
  expect(indexPlan(false, false)).toEqual(['init', '-y'])
  expect(indexPlan(true, false)).toEqual(['index'])
  expect(indexPlan(true, true)).toBeNull()
})

test('killTreeCommand no Windows mata a árvore (cmd.exe + codegraph)', async () => {
  const { killTreeCommand } = await import('../src/main/codegraphCore')
  expect(killTreeCommand(1234, 'win32')).toEqual(['taskkill', ['/T', '/F', '/PID', '1234']])
  expect(killTreeCommand(1234, 'linux')).toBeNull()
})

test('git dir real: worktree usa o commondir; submódulo usa o próprio gitdir', async () => {
  const { parseGitdirFile, commonGitDir } = await import('../src/main/codegraphCore')
  const { resolve } = await import('node:path')
  const proj = resolve('/repos/app-wt')
  const wt = parseGitdirFile('gitdir: /repos/app/.git/worktrees/app-wt\n', proj)
  expect(wt).toBe(resolve('/repos/app/.git/worktrees/app-wt'))
  expect(commonGitDir(wt!, '../..\n')).toBe(resolve('/repos/app/.git'))
  const sub = parseGitdirFile('gitdir: ../.git/modules/lib', resolve('/repos/app/lib'))
  expect(sub).toBe(resolve('/repos/app/.git/modules/lib'))
  expect(commonGitDir(sub!, null)).toBe(sub)
  expect(parseGitdirFile('lixo', proj)).toBeNull()
})
