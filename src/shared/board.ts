/** Perguntas da entrevista (ferramenta AskUserQuestion do Claude Code) mostradas e respondidas no quadro. */

export interface AskOption {
  label: string
  description: string
}

export interface AskQuestion {
  /** Texto original: é a chave da resposta que volta para o Claude. */
  question: string
  header: string
  options: AskOption[]
  multi: boolean
}

export interface PendingAsk {
  id: string
  questions: AskQuestion[]
}

/** Resposta já dada, para o quadro mostrar antes de o Claude gravar o rascunho. */
export interface BoardAnswer {
  phase: number
  label: string
  text: string
  /** Ok da fase: não vira cartão, só fecha a fase. */
  approved?: boolean
}

export type ZoneState = 'approved' | 'current' | 'next'

export interface ZoneItem {
  label: string
  text: string
}

export interface Zone {
  label: string
  hint: string
  state: ZoneState
  items: ZoneItem[]
}

const MAX_TEXT = 20_000
const TITLE_MAX = 160
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Lê o tool_input; null = formato que o quadro não conhece (a pergunta segue no terminal). */
export function parseQuestions(input: unknown): AskQuestion[] | null {
  const list = (input as { questions?: unknown } | null)?.questions
  if (!Array.isArray(list) || !list.length) return null
  const out: AskQuestion[] = []
  for (const raw of list as Record<string, unknown>[]) {
    const question = str(raw?.['question'])
    const options = raw?.['options']
    if (!question || !Array.isArray(options)) return null
    out.push({
      question,
      header: str(raw['header']),
      options: (options as Record<string, unknown>[]).map((o) => ({ label: str(o?.['label']), description: str(o?.['description']) })).filter((o) => o.label),
      multi: raw['multiSelect'] === true
    })
  }
  return out
}

/** Só aceita respostas às perguntas feitas, todas preenchidas. */
export function cleanAnswers(questions: AskQuestion[], answers: unknown): Record<string, string> | null {
  if (!answers || typeof answers !== 'object') return null
  const out: Record<string, string> = {}
  for (const { question } of questions) {
    const a = str((answers as Record<string, unknown>)[question]).trim()
    if (!a) return null
    out[question] = a.slice(0, MAX_TEXT)
  }
  return out
}

export function cleanLog(log: unknown): BoardAnswer[] {
  if (!Array.isArray(log)) return []
  return (log as Record<string, unknown>[])
    .filter((e) => e && Number.isInteger(e['phase']) && (e['phase'] as number) >= 0)
    .slice(0, 20)
    .map((e) => ({ phase: e['phase'] as number, label: str(e['label']).slice(0, 200), text: str(e['text']).slice(0, MAX_TEXT), ...(e['approved'] === true ? { approved: true } : {}) }))
}

/** Resposta do hook PreToolUse que preenche a ferramenta sem abrir a pergunta no terminal. */
export function answerOutput(toolInput: Record<string, unknown>, answers: Record<string, string>): object {
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { ...toolInput, answers } } }
}

export interface QuestionView {
  /** Fase marcada no texto ([2/6]); null = sem marca. */
  phase: number | null
  title: string
  /** Texto longo (resumo da fase), em Markdown. */
  detail: string
  approval: boolean
}

export function viewQuestion(q: AskQuestion): QuestionView {
  const tag = q.question.match(/^\s*\[(\d{1,2})\/\d{1,2}\]\s*/)
  const text = q.question.slice(tag?.[0].length ?? 0).trim()
  const approval = /^aprovar/i.test(q.header)
  const phase = tag && Number(tag[1]) > 0 ? Number(tag[1]) - 1 : null
  if (approval) return { phase, title: 'Confere antes de seguir?', detail: text, approval }
  const [first, ...rest] = text.split('\n')
  if (first.length <= TITLE_MAX) return { phase, title: first, detail: rest.join('\n').trim(), approval }
  return { phase, title: q.header || 'Pergunta', detail: text, approval }
}

const RECOMMENDED = /\s*\(recomendad[ao]\)\s*$/i

export function viewOption(o: AskOption): { label: string; recommended: boolean } {
  return { label: o.label.replace(RECOMMENDED, ''), recommended: RECOMMENDED.test(o.label) }
}

export interface Choice {
  picked: string[]
  text: string
}

export const NO_CHOICE: Choice = { picked: [], text: '' }
export const DONT_KNOW = 'Não sei. Explique o que muda entre as opções e recomende uma.'

/** Texto escrito substitui a opção; em múltipla escolha, soma. '' = ainda sem resposta. */
export function choiceText(q: AskQuestion, c: Choice): string {
  const text = c.text.trim()
  if (!q.multi) return text || (c.picked[0] ?? '')
  return [...c.picked, ...(text ? [text] : [])].join(', ')
}

const plain = (s: string): string => s.replace(/\s*\(recomendad[ao]\)/gi, '')

export function logEntry(q: AskQuestion, answer: string, fallbackPhase: number): BoardAnswer {
  const v = viewQuestion(q)
  const ok = v.approval && /^aprovar\b/i.test(answer.trim())
  return { phase: v.phase ?? fallbackPhase, label: q.header || v.title, text: answer === DONT_KNOW ? 'Não sei (pedi uma recomendação)' : plain(answer), ...(ok ? { approved: true } : {}) }
}

/** Fase em aberto: a do rascunho ou a seguinte à última aprovada no quadro, o que estiver adiante. */
export function openPhase(fromDraft: number, log: BoardAnswer[], total: number): number {
  const approved = log.filter((e) => e.approved).map((e) => e.phase + 1)
  return Math.min(total - 1, Math.max(fromDraft, ...approved, 0))
}

/** Respostas da fase, sem o ok; pergunta refeita fica só com a última resposta. */
export function phaseItems(log: BoardAnswer[], phase: number): ZoneItem[] {
  const map = new Map<string, string>()
  for (const e of log) if (e.phase === phase && !/^aprovar/i.test(e.label)) map.set(e.label, e.text)
  return [...map].map(([label, text]) => ({ label, text }))
}

export const FEATURE_SECTIONS: { label: string; hint: string }[] = [
  { label: 'Briefing', hint: 'Nome, entrega e módulos afetados' },
  { label: 'Motivação', hint: 'O problema que existe hoje' },
  { label: 'Objetivo e escopo', hint: 'O que entra e o que fica de fora' },
  { label: 'Critérios', hint: 'Dado, quando, então; e como verificar' },
  { label: 'Contratos', hint: 'Endpoints, dados enviados e respostas' },
  { label: 'Modelos', hint: 'Campos, tipos e restrições' },
  { label: 'Casos de borda', hint: 'O que pode dar errado' },
  { label: 'Permissões', hint: 'Quem pode fazer o quê' },
  { label: 'Arquivos e etapas', hint: 'O que muda no código e em que ordem' }
]

export const PROJECT_HINTS = [
  'Problema, quem sofre com ele e o que é sucesso',
  'Quem usa, caminhos principais e primeira versão',
  'Dados pessoais, prazo, orçamento e o que nunca pode acontecer',
  'Stack, banco, login, hospedagem e módulos',
  'Marca, sensação e referências',
  'Features em ordem de implementação'
]
