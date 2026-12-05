// Seletor de agente: nomes, menção por mensagem e leitura do frontmatter.

export interface AgentMeta {
  name: string
  description: string
}

/** Nome de agente seguro para ir à linha de comando (`--agent`) e à menção. */
export function isAgentName(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(v)
}

/** Menção que manda o Claude delegar a tarefa ao subagente (formato da typeahead `@`). */
export function agentMention(name: string): string {
  return `@"${name} (agent)" `
}

export function withMention(text: string, agent: string | null): string {
  return agent ? agentMention(agent) + text : text
}

const unquote = (s: string): string => s.trim().replace(/^(['"])(.*)\1$/, '$2').trim()

/** `name` e `description` do frontmatter; nome inválido → null. Sem `name`, usa o nome do arquivo. */
export function parseAgentMeta(fileText: string, fileName: string): AgentMeta | null {
  const text = fileText.startsWith('﻿') ? fileText.slice(1) : fileText
  const lines = text.split(/\r?\n/)
  let name = ''
  let description = ''
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
    for (let i = 1; i < (end < 0 ? 0 : end); i++) {
      const m = lines[i].match(/^(name|description)\s*:(.*)$/)
      if (!m) continue
      let value = m[2].trim()
      if (m[1] === 'description' && /^[>|][+-]?$/.test(value)) value = lines[i + 1]?.trim() ?? ''
      if (m[1] === 'name') name = unquote(value)
      else description = unquote(value)
    }
  }
  if (!name) name = fileName.replace(/\.md$/i, '')
  return isAgentName(name) ? { name, description } : null
}
