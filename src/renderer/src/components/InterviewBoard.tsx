import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ClaudeSessionState } from '@shared/ipc'
import { choiceText, DONT_KNOW, logEntry, NO_CHOICE, viewOption, viewQuestion, type AskQuestion, type Choice, type PendingAsk, type Zone, type ZoneState } from '@shared/board'
import { Markdown } from './Markdown'

/** Conversa que alimenta o quadro. */
export interface BoardChat {
  sessionId: string
  /** Aba restaurada, esperando você continuar. */
  pending: boolean
  exited: boolean
  /** Esperando o MCP do Obsidian antes de abrir o Claude. */
  obsidian: boolean
  state: ClaudeSessionState | undefined
}

/** O que o ProjectView entrega aos dois quadros (projeto novo e feature). */
export interface BoardProps {
  chat: BoardChat | null
  /** Terminal aberto ao lado: as perguntas aparecem nele, não no quadro. */
  terminal: boolean
  onTerminal: (show: boolean) => void
  /** Texto livre para o Claude, quando ele escreveu sem perguntar. */
  onReply: (text: string) => void
  /** Continua a conversa desta aba (restaurada ou encerrada). */
  onContinue: () => void
}

interface Props extends BoardProps {
  title: string
  subtitle: string
  actions?: ReactNode
  zones: Zone[]
  /** Fase usada quando a pergunta não diz de qual é. */
  current: number
  /** Tudo pronto: o que dizer no lugar de "esperando você". */
  finished?: ReactNode
  /** Sem conversa: o que oferecer. */
  empty: ReactNode
  before?: ReactNode
  children?: ReactNode
}

const STATE: Record<ZoneState, string> = { approved: 'Aprovada', current: 'Respondendo agora', next: 'A seguir' }
/** Sem sinal do Claude por este tempo, o motivo costuma estar no terminal. */
const SLOW_START_MS = 12_000

const Prose = ({ text }: { text: string }): React.JSX.Element => <Markdown body={text} resolveLink={() => null} onOpenNote={() => undefined} />

interface Progress {
  askId: string
  index: number
  choices: Choice[]
}

export function InterviewBoard(props: Props): React.JSX.Element {
  const { title, subtitle, actions, zones, current, chat, terminal, onTerminal, before, children } = props
  const ask = !terminal && chat && !chat.exited ? (chat.state?.ask ?? null) : null
  const [saved, setSaved] = useState<Progress | null>(null)
  const progress: Progress = ask && saved?.askId === ask.id ? saved : { askId: ask?.id ?? '', index: 0, choices: [] }
  const question = ask?.questions[progress.index]
  const phase = (question && viewQuestion(question).phase) ?? current
  const active = Math.min(phase, zones.length - 1)

  // Respostas já colocadas, mas ainda não enviadas: vão juntas, na última pergunta.
  const placed = ask ? ask.questions.slice(0, progress.index).map((q, i) => ({ index: i, entry: logEntry(q, choiceText(q, progress.choices[i] ?? NO_CHOICE), current) })) : []

  const zoneRefs = useRef<(HTMLElement | null)[]>([])
  // Com chaves: no Chromium atual scrollIntoView devolve uma Promise, que o React tomaria por função de limpeza.
  useEffect(() => {
    void zoneRefs.current[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  return (
    <div className="sdd board">
      <main className="board-main">
        <header className="sdd-title">
          <div>
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>
          <div className="sdd-actions">
            {actions}
            {chat && (
              <button className="btn" onClick={() => onTerminal(!terminal)} title={terminal ? 'Esconde o terminal e volta a responder no quadro' : 'Mostra a conversa crua; as perguntas passam a aparecer nela'}>
                {terminal ? 'Voltar ao quadro' : 'Ver terminal'}
              </button>
            )}
          </div>
        </header>
        <div className="board-scroll">
          {before}
          <div className="board-zones">
            {zones.map((z, i) => {
              // Passos finais vêm sem fase: não reabrem uma fase já aprovada.
              const asking = question && i === active && (z.state !== 'approved' || viewQuestion(question).phase !== null)
              const state: ZoneState = asking ? 'current' : z.state
              const waiting = placed.filter((p) => p.entry.phase === i)
              const names = new Set(waiting.map((p) => p.entry.label))
              const items = z.items.filter((it) => !names.has(it.label))
              return (
                <section key={z.label} className={`board-zone ${state}`} ref={(el) => void (zoneRefs.current[i] = el)}>
                  <div className="board-zone-head">
                    <h2>{z.label}</h2>
                    <span>{STATE[state]}</span>
                  </div>
                  {items.map((it, n) => (
                    <div key={n} className="board-card">
                      {it.label && <span>{it.label}</span>}
                      <p>{it.text}</p>
                    </div>
                  ))}
                  {waiting.map((p) => (
                    <button key={p.index} className="board-card placed" title="Mudar esta resposta" onClick={() => setSaved({ ...progress, index: p.index })}>
                      <span>{p.entry.label}</span>
                      <p>{p.entry.text}</p>
                    </button>
                  ))}
                  {!items.length && !waiting.length && <p className="board-hint">{z.hint}</p>}
                </section>
              )
            })}
          </div>
          {children}
        </div>
        <section className="board-dock" aria-label="Pergunta do Claude">
          {ask && question && chat ? (
            <AskForm key={`${ask.id}-${progress.index}`} ask={ask} question={question} progress={progress} current={current} sessionId={chat.sessionId} onProgress={setSaved} />
          ) : (
            <DockStatus {...props} />
          )}
        </section>
      </main>
    </div>
  )
}

interface FormProps {
  ask: PendingAsk
  question: AskQuestion
  progress: Progress
  current: number
  sessionId: string
  onProgress: (p: Progress) => void
}

function AskForm({ ask, question, progress, current, sessionId, onProgress }: FormProps): React.JSX.Element {
  const view = viewQuestion(question)
  const [choice, setChoice] = useState<Choice>(progress.choices[progress.index] ?? NO_CHOICE)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const last = progress.index === ask.questions.length - 1
  const approve = view.approval ? question.options.find((o) => /^aprovar/i.test(o.label)) : undefined
  const typed = choice.text.trim() !== ''

  const place = (c: Choice): void => {
    const text = choiceText(question, c)
    if (!text || sending) return
    const choices = ask.questions.map((_, i) => (i === progress.index ? c : (progress.choices[i] ?? NO_CHOICE)))
    if (!last) return onProgress({ askId: ask.id, index: progress.index + 1, choices })
    const texts = ask.questions.map((q, i) => choiceText(q, choices[i]))
    setSending(true)
    void window.cockpit.claude
      .answer(sessionId, ask.id, Object.fromEntries(ask.questions.map((q, i) => [q.question, texts[i]])), ask.questions.map((q, i) => logEntry(q, texts[i], current)))
      .catch(() => false)
      .then((ok) => {
        if (ok) return
        setSending(false)
        setFailed(true)
      })
  }

  const pick = (label: string): void =>
    setChoice((c) => {
      if (!question.multi) return { picked: [label], text: '' }
      return { ...c, picked: c.picked.includes(label) ? c.picked.filter((x) => x !== label) : [...c.picked, label] }
    })

  return (
    <form
      className="board-form"
      onSubmit={(e) => {
        e.preventDefault()
        place(approve && !typed ? NO_CHOICE : choice)
      }}
    >
      <div className="board-question">
        <h2>{view.title}</h2>
        {ask.questions.length > 1 && (
          <span>
            Pergunta {progress.index + 1} de {ask.questions.length}
          </span>
        )}
      </div>
      {view.detail && (
        <div className="board-detail md">
          <Prose text={view.detail} />
        </div>
      )}
      {!approve && (
        <div className="board-options" role="group" aria-label={question.multi ? 'Opções (marque quantas quiser)' : 'Opções'}>
          {question.options.map((o) => {
            const v = viewOption(o)
            const on = choice.picked.includes(o.label) && (question.multi || !typed)
            return (
              <button type="button" key={o.label} aria-pressed={on} className={on ? 'on' : ''} onClick={() => pick(o.label)}>
                <strong>
                  {v.label}
                  {v.recommended && <em>recomendado</em>}
                </strong>
                {o.description && <span>{o.description}</span>}
              </button>
            )
          })}
        </div>
      )}
      {failed && <p className="board-error">Esta pergunta não está mais aberta. Confira em Ver terminal.</p>}
      <div className="board-answer">
        <textarea
          rows={1}
          aria-label={approve ? 'O que ajustar' : 'Responder do seu jeito'}
          placeholder={approve ? 'O que ajustar nesta fase' : question.multi ? 'Marque quantas quiser ou acrescente outra' : 'Ou responda do seu jeito'}
          value={choice.text}
          onChange={(e) => setChoice((c) => ({ ...c, text: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }}
        />
        {progress.index > 0 && (
          <button type="button" className="btn" onClick={() => onProgress({ ...progress, index: progress.index - 1 })}>
            Voltar
          </button>
        )}
        {approve ? (
          <>
            <button type="submit" className="btn" disabled={!typed || sending}>
              Pedir ajuste
            </button>
            <button type="button" className="btn btn-primary" disabled={typed || sending} title={typed ? 'Apague o texto do ajuste para aprovar' : undefined} onClick={() => place({ picked: [approve.label], text: '' })}>
              Aprovar fase
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn" disabled={sending} onClick={() => place({ picked: [], text: DONT_KNOW })}>
              Não sei
            </button>
            <button type="submit" className="btn btn-primary" disabled={sending || !choiceText(question, choice)}>
              {sending ? 'Enviando…' : 'Colocar no quadro'}
            </button>
          </>
        )}
      </div>
    </form>
  )
}

/** Quando não há pergunta aberta: o que o Claude está fazendo e o que você pode fazer. */
function DockStatus({ chat, terminal, finished, empty, onTerminal, onReply, onContinue }: Props): React.JSX.Element {
  const state = chat?.state?.state
  const starting = Boolean(chat && !chat.pending && !chat.exited && !chat.obsidian && (!state || state === 'starting'))
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    setSlow(false)
    if (!starting) return
    const t = window.setTimeout(() => setSlow(true), SLOW_START_MS)
    return () => window.clearTimeout(t)
  }, [starting, chat?.sessionId])
  const [text, setText] = useState('')

  if (finished && (!chat || chat.pending || chat.exited)) return <div className="board-status">{finished}</div>
  if (!chat) return <div className="board-status">{empty}</div>
  if (chat.pending || chat.exited)
    return (
      <div className="board-status">
        <p>{chat.pending ? 'Esta conversa ficou aberta da última vez.' : 'A conversa com o Claude foi encerrada.'}</p>
        <button className="btn btn-primary" onClick={onContinue}>
          Continuar de onde paramos
        </button>
      </div>
    )
  if (chat.obsidian)
    return (
      <div className="board-status">
        <p>Esperando o Obsidian abrir (até 20 s). O Claude precisa dele para ler e gravar no vault.</p>
      </div>
    )
  const openTerminal = (
    <button className="btn" onClick={() => onTerminal(true)}>
      Ver terminal
    </button>
  )
  if (terminal)
    return (
      <div className="board-status">
        <p>Você está respondendo no terminal. Para responder por aqui, volte ao quadro; vale a partir da próxima pergunta.</p>
      </div>
    )
  if (state === 'approval')
    return (
      <div className="board-status warn">
        <p>O Claude pediu uma permissão. Ela só pode ser dada no terminal.</p>
        {openTerminal}
      </div>
    )
  if (state === 'waiting' || state === 'idle')
    return (
      <form
        className="board-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!text.trim()) return
          onReply(text)
          setText('')
        }}
      >
        {finished && <div className="board-status">{finished}</div>}
        {chat.state?.message ? (
          <div className="board-detail md">
            <Prose text={chat.state.message} />
          </div>
        ) : (
          !finished && <p>O Claude está esperando você.</p>
        )}
        <div className="board-answer">
          <textarea
            rows={1}
            aria-label="Responder ao Claude"
            placeholder={finished ? 'Se quiser, peça mais alguma coisa (opcional)' : 'Escreva para o Claude'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }}
          />
          <button type="submit" className={finished ? 'btn' : 'btn btn-primary'} disabled={!text.trim()}>
            Enviar
          </button>
        </div>
      </form>
    )
  return (
    <div className="board-status" aria-live="polite">
      <p>
        {slow ? 'O Claude ainda não respondeu. Ele pode estar pedindo para confiar na pasta.' : starting ? 'Abrindo a conversa com o Claude…' : 'O Claude está pensando na próxima pergunta…'}
      </p>
      {slow && openTerminal}
    </div>
  )
}
