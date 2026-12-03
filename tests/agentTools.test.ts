import { planToolsPatch, applyToolsPatch } from '../src/main/agentToolsCore'

const T = 'mcp__codegraph'
const md = (tools: string, eol = '\n'): string => ['---', 'name: x', tools, '---', 'corpo'].join(eol)

test('lista inline ganha a ferramenta', () => {
  const p = planToolsPatch(md('tools: Read, Edit, mcp__obsidian'), T)
  expect(p).toMatchObject({ kind: 'patch', lineIndex: 2, before: 'tools: Read, Edit, mcp__obsidian', after: 'tools: Read, Edit, mcp__obsidian, mcp__codegraph' })
})

test('lista entre colchetes ganha a ferramenta dentro dos colchetes', () => {
  expect(planToolsPatch(md('tools: [Read, Edit]'), T)).toMatchObject({ kind: 'patch', after: 'tools: [Read, Edit, mcp__codegraph]' })
})

test('já contém ou sem tools → has-access', () => {
  expect(planToolsPatch(md('tools: Read, mcp__codegraph'), T).kind).toBe('has-access')
  expect(planToolsPatch(['---', 'name: x', '---'].join('\n'), T).kind).toBe('has-access')
})

test('lista YAML em bloco ganha um item com a mesma indentação', () => {
  const src = ['---', 'name: x', 'tools:', '  - Read', '  - mcp__obsidian', 'model: y', '---', 'corpo'].join('\n')
  const p = planToolsPatch(src, T)
  expect(p).toMatchObject({ kind: 'patch', lineIndex: 4 })
  if (p.kind !== 'patch') throw new Error('esperava patch')
  expect(applyToolsPatch(src, p)).toBe(
    ['---', 'name: x', 'tools:', '  - Read', '  - mcp__obsidian', '  - mcp__codegraph', 'model: y', '---', 'corpo'].join('\n')
  )
})

test('lista em bloco com CRLF mantém CRLF no item novo', () => {
  const src = ['---', 'tools:', '  - Read', '---', ''].join('\r\n')
  const p = planToolsPatch(src, T)
  if (p.kind !== 'patch') throw new Error('esperava patch')
  expect(applyToolsPatch(src, p)).toBe(['---', 'tools:', '  - Read', '  - mcp__codegraph', '---', ''].join('\r\n'))
})

test('lista em bloco que já contém (com aspas) → has-access', () => {
  expect(planToolsPatch(['---', 'tools:', '  - "mcp__codegraph"', '---'].join('\n'), T).kind).toBe('has-access')
})

test('formatos estranhos → manual', () => {
  expect(planToolsPatch(['---', 'tools:', '---'].join('\n'), T).kind).toBe('manual')
  expect(planToolsPatch(['---', 'tools: >', '  Read', '---'].join('\n'), T).kind).toBe('manual')
})

test('preserva CRLF e o resto byte a byte', () => {
  const src = md('tools: Read', '\r\n')
  const p = planToolsPatch(src, T)
  if (p.kind !== 'patch') throw new Error('esperava patch')
  expect(applyToolsPatch(src, p)).toBe(md('tools: Read, mcp__codegraph', '\r\n'))
})

test('tools: no corpo (fora do frontmatter) é ignorado', () => {
  expect(planToolsPatch(['---', 'name: x', '---', 'tools: Read'].join('\n'), T).kind).toBe('has-access')
})

test('arquivo sem frontmatter → has-access', () => {
  expect(planToolsPatch('# só texto\ntools: Read', T).kind).toBe('has-access')
})

test('tools: inline entre aspas ou com comentário → manual (não quebra o YAML)', () => {
  expect(planToolsPatch(md('tools: "Read, Grep, Glob"'), T).kind).toBe('manual')
  expect(planToolsPatch(md("tools: 'Read, Grep'"), T).kind).toBe('manual')
  expect(planToolsPatch(md('tools: Read, Grep  # comentário'), T).kind).toBe('manual')
})

test('decodeUtf8Exact: só aceita bytes que voltam idênticos (ANSI com acento → null)', async () => {
  const { decodeUtf8Exact } = await import('../src/main/agentToolsCore')
  expect(decodeUtf8Exact(Buffer.from('---\ntools: Read\n---\nação', 'utf8'))).toBe('---\ntools: Read\n---\nação')
  expect(decodeUtf8Exact(Buffer.from([0x61, 0xe7, 0xe3, 0x6f]))).toBeNull() // "ação" em Windows-1252
})
