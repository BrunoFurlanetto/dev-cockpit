import { agentMention, isAgentName, parseAgentMeta, withMention } from '../src/shared/agents'

test('lê name e description do frontmatter', () => {
  const text = '---\nname: lucas-mendes-dev\ndescription: "Dev — implementa features"\ntools: Read, Edit\n---\n\nCorpo'
  expect(parseAgentMeta(text, 'qualquer.md')).toEqual({ name: 'lucas-mendes-dev', description: 'Dev — implementa features' })
})

test('sem name usa o nome do arquivo; CRLF e BOM não atrapalham', () => {
  const text = '﻿---\r\ndescription: Revisor\r\n---\r\n'
  expect(parseAgentMeta(text, 'pedro-alves-reviewer.md')).toEqual({ name: 'pedro-alves-reviewer', description: 'Revisor' })
})

test('description em bloco (> ou |) vira a primeira linha do bloco', () => {
  const text = '---\nname: qa\ndescription: >\n  Testa tudo\n  e mais um pouco\n---\n'
  expect(parseAgentMeta(text, 'qa.md')).toEqual({ name: 'qa', description: 'Testa tudo' })
})

test('sem frontmatter: nome do arquivo, sem descrição', () => {
  expect(parseAgentMeta('# só texto', 'solto.md')).toEqual({ name: 'solto', description: '' })
})

test('nome inválido no frontmatter → null (não vai para a linha de comando)', () => {
  expect(parseAgentMeta("---\nname: x'; rm -rf /\n---\n", 'x.md')).toBeNull()
})

test('isAgentName aceita nomes de agente e recusa o resto', () => {
  expect(isAgentName('rafael-santos-orchestrator')).toBe(true)
  expect(isAgentName('impeccable:impeccable-documenter')).toBe(true)
  expect(isAgentName('Explore')).toBe(true)
  expect(isAgentName('')).toBe(false)
  expect(isAgentName('-flag')).toBe(false)
  expect(isAgentName('a b')).toBe(false)
  expect(isAgentName('a"b')).toBe(false)
  expect(isAgentName('x'.repeat(65))).toBe(false)
  expect(isAgentName(42)).toBe(false)
})

test('menção no formato da typeahead do Claude Code', () => {
  expect(agentMention('lucas-mendes-dev')).toBe('@"lucas-mendes-dev (agent)" ')
})

test('withMention prefixa o prompt; sem agente devolve o texto igual', () => {
  expect(withMention('faça X', 'qa')).toBe('@"qa (agent)" faça X')
  expect(withMention('faça X', null)).toBe('faça X')
})
