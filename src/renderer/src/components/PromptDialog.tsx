import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectInfo, PromptHistoryEntry, VaultNote } from '@shared/ipc'
import { relativeTime } from '../format'
import { CloseIcon } from './Icons'
import { buildPrPrompt, type PromptSource } from '../prPrompt'

export interface ClaudeSessionRef {
  sessionId: string
  title: string
}

export type PromptTarget = 'new' | string

interface Props {
  /** Nota do vault (Implementar com Claude) ou comentários de um PR. */
  source: PromptSource
  projects: ProjectInfo[]
  defaultProjectId: string | null
  /** Sessões do Claude abertas por projeto. */
  sessionsByProject: Record<string, ClaudeSessionRef[]>
  onSend: (projectId: string, target: PromptTarget, text: string, openReview: boolean) => void
  onClose: () => void
}

type Mode = 'plan' | 'direct'

/** Tarefas pendentes (`- [ ] ...`) do corpo da nota. */
export function pendingTasks(body: string): string[] {
  const out: string[] = []
  for (const line of body.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:[-*+]|\d+[.)])\s+\[ \]\s+(.+)$/)
    if (m) out.push(m[1].trim())
  }
  return out
}

export function buildPrompt(note: VaultNote, mode: Mode, attachNote: boolean, markTasks: boolean): string {
  const tasks = pendingTasks(note.body)
  const parts: string[] = []
  parts.push(`Implemente a partir da nota [[${note.title}]] do vault (${note.absPath}).`)
  if (tasks.length) {
    parts.push(['Tarefas pendentes:', ...tasks.map((t) => `- ${t}`)].join('\n'))
  } else {
    parts.push('A nota não tem tarefas pendentes marcadas; siga o objetivo descrito nela.')
  }
  parts.push(
    mode === 'plan'
      ? 'Antes de alterar qualquer código, apresente um plano curto e espere minha aprovação.'
      : 'Pode implementar direto; ao final, resuma o que mudou e rode os testes relevantes.'
  )
  if (markTasks && tasks.length) {
    parts.push(
      `Ao concluir cada tarefa, marque-a como feita na própria nota editando o arquivo ${note.absPath} (troque "- [ ]" por "- [x]" na linha da tarefa, sem mudar o resto do arquivo).`
    )
  }
  if (attachNote) {
    parts.push(`Conteúdo da nota:\n---\n${note.body.trim()}\n---`)
  }
  return parts.join('\n\n')
}

export function PromptDialog({ source, projects, defaultProjectId, sessionsByProject, onSend, onClose }: Props): React.JSX.Element {
  const [projectId, setProjectId] = useState<string>(defaultProjectId ?? projects[0]?.id ?? '')
  const sessions = sessionsByProject[projectId] ?? []
  const [target, setTarget] = useState<PromptTarget>(sessions[0]?.sessionId ?? 'new')
  const [mode, setMode] = useState<Mode>('plan')
  const [attachNote, setAttachNote] = useState(true)
  const [markTasks, setMarkTasks] = useState(true)
  const [openReview, setOpenReview] = useState(false)
  const note = source.kind === 'note' ? source.note : null
  const generated = useMemo(
    () => (source.kind === 'note' ? buildPrompt(source.note, mode, attachNote, markTasks) : buildPrPrompt(source.pr, source.items, mode)),
    [source, mode, attachNote, markTasks]
  )
  const [text, setText] = useState(generated)
  const [edited, setEdited] = useState(false)
  const [history, setHistory] = useState<PromptHistoryEntry[]>([])
  const [showHistory, setShowHistory] = useState(false)
  const textRef = useRef<HTMLTextAreaElement>(null)

  // Enquanto o usuário não editar, o texto acompanha as opções.
  useEffect(() => {
    if (!edited) setText(generated)
  }, [generated, edited])

  // Histórico só para notas (a chave é o caminho da nota).
  const historyKey = note?.path ?? null
  useEffect(() => {
    if (historyKey) void window.cockpit.prompts.history(historyKey).then(setHistory)
    textRef.current?.focus()
  }, [historyKey])

  // Ao trocar de projeto, a sessão volta para a primeira disponível (ou nova).
  useEffect(() => {
    const list = sessionsByProject[projectId] ?? []
    setTarget((t) => (t !== 'new' && list.some((s) => s.sessionId === t) ? t : (list[0]?.sessionId ?? 'new')))
  }, [projectId, sessionsByProject])

  const send = (): void => {
    if (!projectId || !text.trim()) return
    if (historyKey) void window.cockpit.prompts.save(historyKey, { ts: Date.now(), projectId, text })
    onSend(projectId, target, text, openReview)
    onClose()
  }

  const tasks = note ? pendingTasks(note.body).length : 0
  const heading = note ? 'Implementar com Claude' : 'Corrigir PR com Claude'

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section
        className="modal prompt-modal"
        role="dialog"
        aria-label={heading}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose()
          if (e.key === 'Enter' && e.ctrlKey) {
            e.preventDefault()
            send()
          }
        }}
      >
        <div className="modal-head">
          <div className="prompt-title">
            <span className="prompt-heading">{heading}</span>
            <span className="prompt-origin">
              origem:{' '}
              <span>
                {source.kind === 'note'
                  ? source.note.path
                  : `PR #${source.pr.number} · ${source.items.length} ${source.items.length === 1 ? 'item' : 'itens'}`}
              </span>
            </span>
          </div>
          <button className="icon-btn" aria-label="Fechar" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>

        <div className="modal-body">
          <div className="prompt-choices">
            <label className="field">
              <span className="label">Projeto</span>
              <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="field">
              <span className="label">Sessão</span>
              <div className="seg" role="radiogroup" aria-label="Sessão">
                <button type="button" role="radio" aria-checked={target === 'new'} className={target === 'new' ? 'on' : ''} onClick={() => setTarget('new')}>
                  Nova sessão
                </button>
                {sessions.map((s) => (
                  <button
                    key={s.sessionId}
                    type="button"
                    role="radio"
                    aria-checked={target === s.sessionId}
                    className={target === s.sessionId ? 'on' : ''}
                    onClick={() => setTarget(s.sessionId)}
                  >
                    {s.title}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <span className="label">Modo</span>
              <div className="seg" role="radiogroup" aria-label="Modo">
                <button type="button" role="radio" aria-checked={mode === 'plan'} className={mode === 'plan' ? 'on' : ''} onClick={() => setMode('plan')}>
                  Planejar antes
                </button>
                <button type="button" role="radio" aria-checked={mode === 'direct'} className={mode === 'direct' ? 'on' : ''} onClick={() => setMode('direct')}>
                  Implementar direto
                </button>
              </div>
            </div>
          </div>

          <label className="field">
            <span className="label">
              Prompt <span className="prompt-hint">gerado a partir {note ? 'da nota' : 'dos comentários'} · edite à vontade</span>
              {edited && (
                <button
                  type="button"
                  className="link-btn prompt-regen"
                  onClick={() => {
                    setEdited(false)
                    setText(generated)
                  }}
                >
                  regenerar
                </button>
              )}
            </span>
            <textarea
              ref={textRef}
              className="input prompt-text"
              rows={12}
              value={text}
              spellCheck={false}
              onChange={(e) => {
                setText(e.target.value)
                setEdited(true)
              }}
            />
          </label>

          <div className="prompt-options">
            {note && (
              <>
                <label>
                  <input type="checkbox" checked={attachNote} onChange={(e) => setAttachNote(e.target.checked)} />
                  Anexar a nota completa como contexto
                </label>
                <label title={tasks ? undefined : 'a nota não tem tarefas pendentes'}>
                  <input type="checkbox" checked={markTasks} disabled={!tasks} onChange={(e) => setMarkTasks(e.target.checked)} />
                  Marcar tarefas na nota ao concluir
                </label>
              </>
            )}
            <label title="Abre a revisão do git quando o Claude terminar de responder">
              <input type="checkbox" checked={openReview} onChange={(e) => setOpenReview(e.target.checked)} />
              Abrir revisão do git no final
            </label>
          </div>

          {history.length > 0 && (
            <div className="prompt-history">
              <button type="button" className="link-btn" onClick={() => setShowHistory((v) => !v)}>
                {showHistory ? 'esconder histórico' : `histórico desta nota (${history.length})`}
              </button>
              {showHistory && (
                <ul>
                  {history.map((h) => (
                    <li key={h.ts}>
                      <button
                        type="button"
                        onClick={() => {
                          setText(h.text)
                          setEdited(true)
                        }}
                        title="Usar este prompt"
                      >
                        <span className="ph-when">
                          {relativeTime(h.ts) || 'agora'} · {h.projectId}
                        </span>
                        <span className="ph-text">{h.text.split('\n')[0]}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="setup-foot">
          <span className="prompt-foot-hint">Ctrl+Enter envia{note ? ' · o prompt fica salvo no histórico da nota' : ''}</span>
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={!projectId || !text.trim()} onClick={send}>
            Enviar para o Claude
          </button>
        </div>
      </section>
    </div>
  )
}
