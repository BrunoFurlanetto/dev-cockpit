import { describe, expect, it } from 'vitest'
import { passwordResponder, sanitizeServer, sshCommand } from '../src/main/sshCore'

describe('sanitizeServer', () => {
  it('aceita servidor válido e normaliza', () => {
    expect(sanitizeServer({ label: ' prod ', host: 'app.exemplo.com', user: 'deploy', port: 2222 })).toEqual({
      label: 'prod',
      host: 'app.exemplo.com',
      user: 'deploy',
      port: 2222
    })
  })

  it('usa porta 22 por padrão e aceita IPv6 entre colchetes', () => {
    expect(sanitizeServer({ label: 'x', host: '[::1]', user: 'root' }).port).toBe(22)
  })

  it.each([
    ['host com espaço', { label: 'x', host: 'a b', user: 'u' }],
    ['host com ;', { label: 'x', host: 'a;calc', user: 'u' }],
    ['host iniciando com hífen (vira opção)', { label: 'x', host: '-oProxyCommand=calc', user: 'u' }],
    ['usuário com $', { label: 'x', host: 'h', user: '$(calc)' }],
    ['usuário iniciando com hífen', { label: 'x', host: 'h', user: '-l' }],
    ['porta fora do intervalo', { label: 'x', host: 'h', user: 'u', port: 70000 }],
    ['sem nome', { label: ' ', host: 'h', user: 'u' }]
  ])('recusa %s', (_n, input) => {
    expect(() => sanitizeServer(input)).toThrow()
  })
})

describe('sshCommand', () => {
  it('monta a linha do ssh', () => {
    expect(sshCommand({ host: 'h.com', user: 'u', port: 22 })).toBe('ssh -p 22 u@h.com')
  })
})

describe('passwordResponder', () => {
  const setup = (pw: string | null = 's3cr3t', windowMs = 60_000) => {
    let t = 0
    const writes: string[] = []
    const feed = passwordResponder(() => pw, (d) => writes.push(d), { windowMs, now: () => t })
    return { feed, writes, advance: (ms: number) => (t += ms) }
  }

  it('digita a senha no prompt do ssh', () => {
    const { feed, writes } = setup()
    feed("deploy@app.exemplo.com's pass")
    expect(writes).toEqual([])
    feed('word: ')
    expect(writes).toEqual(['s3cr3t\r'])
  })

  it('responde só uma vez (senha errada: o usuário digita)', () => {
    const { feed, writes } = setup()
    feed("u@h's password: ")
    feed("Permission denied, please try again.\r\nu@h's password: ")
    expect(writes).toHaveLength(1)
  })

  it('ignora a pergunta de host desconhecido e cores ANSI', () => {
    const { feed, writes } = setup()
    feed('Are you sure you want to continue connecting (yes/no/[fingerprint])? ')
    expect(writes).toEqual([])
    feed('\x1b[1mPassword:\x1b[0m ')
    expect(writes).toEqual(['s3cr3t\r'])
  })

  it('não digita fora da janela de tempo', () => {
    const { feed, writes, advance } = setup('x', 1000)
    advance(2000)
    feed('Password: ')
    expect(writes).toEqual([])
  })

  it('sem senha salva não escreve nada', () => {
    const { feed, writes } = setup(null)
    feed('Password: ')
    expect(writes).toEqual([])
  })
})
