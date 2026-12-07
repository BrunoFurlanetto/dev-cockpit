import type { PullRequestDetail, VaultNote } from '@shared/ipc'
import type { VaultMode } from '@shared/vaultMode'
import type { PrSendItem } from './components/PullRequestsPanel'

/** Origem do modal de prompt: nota do vault ou comentários de um PR. */
export type PromptSource = { kind: 'note'; note: VaultNote; origin?: VaultMode } | { kind: 'pr'; pr: PullRequestDetail; items: PrSendItem[] }

/**
 * Remove caracteres de controle (menos tab e quebra de linha), DEL e ESC.
 * Texto do GitHub vai colado no terminal: um ESC fecharia o bracketed paste
 * e um \r enviaria a linha antes da hora.
 */
export function stripControl(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
}

const quote = (body: string): string =>
  stripControl(body.trim() || '(sem texto)')
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n')

/** Até 8 linhas finais do trecho do diff, com o cabeçalho @@. */
function hunkExcerpt(hunk: string): string {
  const lines = stripControl(hunk).split('\n')
  if (lines.length <= 9) return lines.join('\n')
  return [lines[0], '…', ...lines.slice(-8)].join('\n')
}

function itemText(item: PrSendItem, i: number): string {
  const n = i + 1
  if (item.kind === 'comment') {
    const c = item.comment
    return `${n}. Comentário geral de ${stripControl(c.author)} (${c.url}):\n${quote(c.body)}`
  }
  if (item.kind === 'review') {
    const r = item.review
    return `${n}. Review geral de ${stripControl(r.author)} (${stripControl(r.state)}) (${r.url}):\n${quote(r.body)}`
  }
  const t = item.thread
  const where = `${stripControl(t.path)}:${t.line ?? '?'}`
  const tags = [t.isResolved ? 'resolvida' : '', t.isOutdated ? 'desatualizada' : ''].filter(Boolean).join(', ')
  const parts = [`${n}. Comentário inline em ${where}${tags ? ` (${tags})` : ''}:`]
  if (t.diffHunk) parts.push('```diff\n' + hunkExcerpt(t.diffHunk) + '\n```')
  t.comments.forEach((c, j) => {
    const who = stripControl(c.author)
    parts.push(`${j === 0 ? `${who} comentou` : `Resposta de ${who}`} (${c.url}):\n${quote(c.body)}`)
  })
  return parts.join('\n')
}

export function buildPrPrompt(pr: PullRequestDetail, items: PrSendItem[], mode: 'plan' | 'direct'): string {
  const head = stripControl(pr.headRef)
  const parts: string[] = []
  parts.push(`Corrija no código local o que os comentários do PR #${pr.number} ${stripControl(pr.title)} (${pr.url}) pedem.`)
  parts.push(`Branch do PR: ${head} → ${stripControl(pr.baseRef)}. Antes de alterar qualquer arquivo, confira se a branch atual é ${head}; se não for, avise e não altere nada.`)
  parts.push(['Comentários:', ...items.map(itemText)].join('\n\n'))
  parts.push(
    mode === 'plan'
      ? 'Antes de alterar qualquer código, apresente um plano curto por comentário e espere minha aprovação.'
      : 'Pode corrigir direto.'
  )
  parts.push('Ao final, resuma o que mudou para cada comentário.')
  return parts.join('\n\n')
}
