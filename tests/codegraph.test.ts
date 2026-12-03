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

test('psQuote escapa apóstrofo e mantém espaços', () => {
  expect(psQuote("C:\Users\O'Neil\App Data\m.json")).toBe("'C:\Users\O''Neil\App Data\m.json'")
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
