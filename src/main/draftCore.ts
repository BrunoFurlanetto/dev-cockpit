import type { DraftPhase, ProjectDraft } from '@shared/sdd'

/** Rascunho da entrevista (skill planejar-projeto): gravado quando você pausa e confirma. */

export const PHASES = ['Por quê', 'O quê', 'Regras', 'Como', 'Visual', 'Fechamento']

function answersOf(ls: string[]): { q: string; a: string }[] {
  const out: { q: string; a: string }[] = []
  for (const raw of ls) {
    const line = raw.trim()
    if (!line || /^[-*_]{3,}$/.test(line) || /^\|[\s|:-]+\|$/.test(line)) continue
    const item = line.replace(/^(?:[-*+]|\d+[.)])\s+/, '')
    const bold = item.match(/^\*\*(.+?):?\*\*:?\s*(.*)$/)
    const colon = item.match(/^([^:|]{2,40}):\s+(.+)$/)
    const row = line.startsWith('|') ? line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim()) : null
    if (row && row.length >= 2) out.push({ q: row[0], a: row.slice(1).join(' · ') })
    else if (/^#{3,6}\s/.test(line)) out.push({ q: line.replace(/^#+\s+/, ''), a: '' })
    else if (bold) out.push({ q: bold[1], a: bold[2] })
    else if (colon) out.push({ q: colon[1], a: colon[2] })
    else {
      const last = out[out.length - 1]
      if (last && (last.a === '' || /^\s/.test(raw))) last.a = last.a ? `${last.a} ${item}` : item
      else out.push({ q: '', a: item })
    }
  }
  return out.map(({ q, a }) => ({ q: q.replace(/[*`]/g, ''), a: a.replace(/\*\*|`/g, '') }))
}

export function parseDraft(path: string, body: string, fm: Record<string, string>): ProjectDraft {
  const n = Number(fm['fase_concluida'])
  const approved = Number.isInteger(n) ? Math.min(6, Math.max(0, n)) : 0
  const status = fm['status'] ?? ''
  const done = /^conclu/i.test(status)
  const sections: { title: string; lines: string[] }[] = []
  for (const l of body.split(/\r?\n/)) {
    const h = l.match(/^##\s+(.*?)\s*$/)
    if (h) sections.push({ title: h[1], lines: [] })
    else sections[sections.length - 1]?.lines.push(l)
  }
  const current = Math.min(5, approved)
  const open = sections.find((s) => /^fase em aberto/i.test(s.title))
  const phases: DraftPhase[] = PHASES.map((label, i) => {
    const own = sections.find((s) => Number(s.title.match(/^Fase\s+(\d)/i)?.[1]) === i + 1)
    const ls = [...(own?.lines ?? []), ...(!done && i === current ? (open?.lines ?? []) : [])]
    return { label, state: done || i < approved ? 'approved' : i === current ? 'current' : 'next', answers: answersOf(ls) }
  })
  const confirm = (sections.find((s) => /CONFIRMAR/.test(s.title))?.lines ?? [])
    .map((l) => l.replace(/^\s*[-*+]\s+(\[ \]\s*)?/, '').trim())
    .filter((l) => l && !/^(—|-|nenhum.*)$/i.test(l))
  return { path, status, updated: fm['atualizado'] || null, phases, confirm, current, done }
}
