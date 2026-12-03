// "Liberar nos agentes": acrescenta uma ferramenta à linha `tools:` do
// frontmatter de um agente do Claude Code, mexendo só no necessário.

import type { ToolsPatch } from '@shared/ipc'

export type { ToolsPatch }

const unquote = (s: string): string => s.trim().replace(/^(['"])(.*)\1$/, '$2').trim()

/** Linhas sem separador e o separador depois de cada uma ('' na última). */
function splitLines(text: string): { lines: string[]; seps: string[] } {
  const parts = text.split(/(\r?\n)/)
  const lines: string[] = []
  const seps: string[] = []
  for (let i = 0; i < parts.length; i += 2) {
    lines.push(parts[i])
    seps.push(parts[i + 1] ?? '')
  }
  return { lines, seps }
}

export function planToolsPatch(fileText: string, tool: string): ToolsPatch {
  const text = fileText.startsWith('﻿') ? fileText.slice(1) : fileText
  const { lines, seps } = splitLines(text)
  if (lines[0]?.trim() !== '---') return { kind: 'has-access' }
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
  if (end < 0) return { kind: 'has-access' }
  const eol = text.includes('\r\n') ? '\r\n' : '\n'

  for (let i = 1; i < end; i++) {
    const m = lines[i].match(/^tools\s*:(.*)$/)
    if (!m) continue
    const rest = m[1].trim()

    if (rest === '') {
      // Lista em bloco: "  - Item" em cada linha.
      let last = -1
      let indent = ''
      const items: string[] = []
      for (let k = i + 1; k < end; k++) {
        const item = lines[k].match(/^(\s+)-\s+(.+?)\s*$/)
        if (item) {
          last = k
          indent = item[1]
          items.push(unquote(item[2]))
          continue
        }
        if (/^\s+\S/.test(lines[k])) return { kind: 'manual' }
        break
      }
      if (last < 0) return { kind: 'manual' }
      if (items.includes(tool)) return { kind: 'has-access' }
      const sep = seps[last] || eol
      return { kind: 'patch', lineIndex: last, before: lines[last], after: `${lines[last]}${sep}${indent}- ${tool}` }
    }

    if (/^[>|&*!{]/.test(rest)) return { kind: 'manual' }
    // Escalar inteiro entre aspas ou comentário na linha: acrescentar no fim quebraria o YAML.
    if (/^['"]/.test(rest) || /\s#/.test(rest)) return { kind: 'manual' }

    if (rest.startsWith('[')) {
      if (!rest.endsWith(']')) return { kind: 'manual' }
      const inner = rest.slice(1, -1).trim()
      const items = inner ? inner.split(',').map(unquote) : []
      if (items.includes(tool)) return { kind: 'has-access' }
      const after = lines[i].replace(/\s*\]\s*$/, inner ? `, ${tool}]` : `${tool}]`)
      return { kind: 'patch', lineIndex: i, before: lines[i], after }
    }

    const items = rest.split(',').map(unquote)
    if (items.includes(tool)) return { kind: 'has-access' }
    return { kind: 'patch', lineIndex: i, before: lines[i], after: `${lines[i].trimEnd()}, ${tool}` }
  }
  return { kind: 'has-access' }
}

export function applyToolsPatch(fileText: string, patch: Extract<ToolsPatch, { kind: 'patch' }>): string {
  const bom = fileText.startsWith('﻿') ? '﻿' : ''
  const { lines, seps } = splitLines(bom ? fileText.slice(1) : fileText)
  if (lines[patch.lineIndex] !== patch.before) throw new Error('o arquivo mudou desde a prévia')
  lines[patch.lineIndex] = patch.after
  return bom + lines.map((l, i) => l + seps[i]).join('')
}

/** Decodifica UTF-8 só se for reversível byte a byte; arquivo em outra codificação → null (fica manual). */
export function decodeUtf8Exact(buf: Buffer): string | null {
  const text = buf.toString('utf8')
  return Buffer.from(text, 'utf8').equals(buf) ? text : null
}
