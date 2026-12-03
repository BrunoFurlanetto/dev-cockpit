import { obsidianEndpoint as ep, obsidianOpenUrl, waitForPort, clampWait, OBSIDIAN_WAIT_MS } from '../src/main/obsidianCore'

const cfg = (o: object) => JSON.stringify(o)
const sse = (url: string) => ({ obsidian: { type: 'sse', url } })

test('escopo de usuário', () => {
  expect(ep(cfg({ mcpServers: sse('http://localhost:22360/sse') }), null)).toEqual({ port: 22360 })
  expect(ep(cfg({ mcpServers: { obsidian: { type: 'http', url: 'http://127.0.0.1:9000/mcp' } } }), null)).toEqual({ port: 9000 })
})

test('escopo de projeto tem precedência e casa barra/maiúscula/barra final', () => {
  const text = cfg({ mcpServers: sse('http://localhost:22360/sse'), projects: { 'C:/Users/bruno/proj': { mcpServers: sse('http://localhost:7000/sse') } } })
  expect(ep(text, String.raw`C:\Users\Bruno\proj\ `.trim())).toEqual({ port: 7000 })
  expect(ep(text, String.raw`C:\Users\bruno\outro`)).toEqual({ port: 22360 })
})

test('remoto, stdio, ausente ou JSON inválido → desligado', () => {
  expect(ep(cfg({ mcpServers: sse('https://vault.example.com:22360/sse') }), null)).toBeNull()
  expect(ep(cfg({ mcpServers: { obsidian: { command: 'npx', args: ['x'] } } }), null)).toBeNull()
  expect(ep(cfg({ mcpServers: { obsidian: { type: 'sse', url: 'nada' } } }), null)).toBeNull()
  expect(ep(cfg({ mcpServers: {} }), null)).toBeNull()
  expect(ep('{quebrado', null)).toBeNull()
  expect(ep('', null)).toBeNull()
})

test('link obsidian:// com espaço e acento; sem vault abre o último', () => {
  expect(obsidianOpenUrl(String.raw`C:\Users\bruno\Desktop\Vault Pessoal`)).toBe('obsidian://open?vault=Vault%20Pessoal')
  expect(obsidianOpenUrl('C:/Notas/Anotações/')).toBe('obsidian://open?vault=Anota%C3%A7%C3%B5es')
  expect(obsidianOpenUrl('  ')).toBe('obsidian://open')
})

const fakeSleep = () => {
  const clock = { t: 0 }
  return { clock, sleep: async (ms: number) => void (clock.t += ms), now: () => clock.t }
}

test('waitForPort: porta abre no meio', async () => {
  const { clock, sleep, now } = fakeSleep()
  const ok = await waitForPort(async () => clock.t >= 1500, { timeoutMs: 20000, intervalMs: 500, sleep, now })
  expect(ok).toBe(true)
  expect(clock.t).toBe(1500)
})

test('waitForPort: estoura o prazo', async () => {
  const { clock, sleep, now } = fakeSleep()
  expect(await waitForPort(async () => false, { timeoutMs: 2000, intervalMs: 500, sleep, now })).toBe(false)
  expect(clock.t).toBe(2000)
})

test('waitForPort: cancelamento ("abrir sem o vault") encerra com false', async () => {
  const { sleep, now } = fakeSleep()
  const ac = new AbortController()
  let calls = 0
  const r = await waitForPort(async () => (++calls === 2 && ac.abort(), false), { timeoutMs: 20000, intervalMs: 500, signal: ac.signal, sleep, now })
  expect(r).toBe(false)
  expect(calls).toBe(2)
})

test('clampWait', () => {
  expect(clampWait(5000)).toBe(5000)
  expect(clampWait(-1)).toBe(0)
  expect(clampWait(1e9)).toBe(OBSIDIAN_WAIT_MS)
  expect(clampWait(NaN)).toBe(OBSIDIAN_WAIT_MS)
  expect(clampWait('10')).toBe(OBSIDIAN_WAIT_MS)
})

test('sharedWait: pedidos simultâneos na mesma porta compartilham uma espera; depois libera', async () => {
  const { sharedWait } = await import('../src/main/obsidianCore')
  let starts = 0
  let release!: (v: boolean) => void
  const start = () => (starts++, new Promise<boolean>((r) => (release = r)))
  const a = sharedWait(22360, start)
  const b = sharedWait(22360, start)
  expect(starts).toBe(1)
  release(true)
  expect(await Promise.all([a, b])).toEqual([true, true])
  void sharedWait(22360, async () => (starts++, false))
  expect(starts).toBe(2)
})

test('waitForPort: prazo é tempo de relógio — checagens lentas (connect em timeout) contam', async () => {
  const { clock, sleep, now } = fakeSleep()
  const slowCheck = async () => ((clock.t += 500), false)
  expect(await waitForPort(slowCheck, { timeoutMs: 2000, intervalMs: 500, sleep, now })).toBe(false)
  expect(clock.t).toBeLessThanOrEqual(2500)
})
