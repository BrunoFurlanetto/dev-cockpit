import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentInfo, ProjectInfo, PromptHistoryEntry, VaultNote } from '@shared/ipc'
import { withMention } from '@shared/agents'
import type { VaultMode } from '@shared/vaultMode'
import { relativeTime } from '../format'
import { CloseIcon } from './Icons'
import { ORCHESTRATOR_AGENT, type FeatureDetail } from '@shared/sdd'
import { buildPrPrompt, stripControl, type PromptSource } from '../prPrompt'
import { implementSpecPrompt } from '../sddPrompts'

export interface ClaudeSessionRef {
  sessionId: string
  title: string
}

export type PromptTarget = 'new' | string

/** Sessão escolhida depois que a lista muda: a escolha fica enquanto valer; trocar de projeto volta à primeira aberta. */
export function nextTarget(current: PromptTarget, sessionIds: string[], projectChanged: boolean): PromptTarget {
  if (!projectChanged && (current === 'new' || sessionIds.includes(current))) return current
  return sessionIds[0] ?? 'new'
}

interface Props {
  /** Nota do vault (Implementar com Claude) ou comentários de um PR. */
  source: PromptSource
  projects: ProjectInfo[]
  defaultProjectId: string | null
  /** Sessões do Claude abertas por projeto. */
  sessionsByProject: Record<string, ClaudeSessionRef[]>
  /** sessionAgent: só com target 'new' — a sessão nova roda como esse agente (`--agent`). */
  onSend: (projectId: string, target: PromptTarget, text: string, openReview: boolean, sessionAgent?: string) => void
  onClose: () => void
}

type Mode = 'plan' | 'direct'
/** 'session' = a sessão nova inteira roda como o agente; 'mention' = o prompt menciona o agente. */
type AgentHow = 'session' | 'mention'

/** Tarefas pendentes (`- [ ] ...`) do corpo da nota. */
export function pendingTasks(body: string): string[] {
  const out: string[] = []
  for (const line of body.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:[-*+]|\d+[.)])\s+\[ \]\s+(.+)$/)
    if (m) out.push(m[1].trim())
  }
  return out
}

/** De onde vem a nota: vault do Obsidian ou um .md da pasta do projeto (modo Projeto do painel). */
export type NoteOrigin = VaultMode

export function buildPrompt(note: VaultNote, mode: Mode, attachNote: boolean, markTasks: boolean, origin: NoteOrigin = 'vault'): string {
  const tasks = pendingTasks(note.body)
  const fromProject = origin === 'project'
  const parts: string[] = []
  parts.push(
    fromProject
      ? `Implemente a partir do arquivo \`${note.path}\` do projeto (${note.absPath}).`
      : `Implemente a partir da nota [[${note.title}]] do vault (${note.absPath}).`
  )
  if (tasks.length) {
    parts.push(['Tarefas pendentes:', ...tasks.map((t) => `- ${t}`)].join('\n'))
  } else {
    parts.push(`${fromProject ? 'O arquivo' : 'A nota'} não tem tarefas pendentes marcadas; siga o objetivo descrito ${fromProject ? 'nele' : 'nela'}.`)
  }
  parts.push(
    mode === 'plan'
      ? 'Antes de alterar qualquer código, apresente um plano curto e espere minha aprovação.'
      : 'Pode implementar direto; ao final, resuma o que mudou e rode os testes relevantes.'
  )
  if (markTasks && tasks.length) {
    parts.push(
      `Ao concluir cada tarefa, marque-a como feita ${fromProject ? 'no próprio arquivo' : 'na própria nota'} editando ${note.absPath} (troque "- [ ]" por "- [x]" na linha da tarefa, sem mudar o resto do arquivo).`
    )
  }
  if (attachNote) {
    parts.push(`Conteúdo ${fromProject ? 'do arquivo' : 'da nota'}:\n---\n${note.body.trim()}\n---`)
  }
  // Colado no terminal: um ESC na nota fecharia o bracketed paste.
  return stripControl(parts.join('\n\n'))
}

/** Chave do histórico de prompts: caminho da nota no vault; docs do projeto têm chave própria (não colidem com o vault). */
export function promptHistoryKey(note: VaultNote, origin: NoteOrigin = 'vault'): string {
  return origin === 'project' ? `projeto:${note.absPath}` : note.path
}

export function PromptDialog({ source, projects, defaultProjectId, sessionsByProject, onSend, onClose }: Props): React.JSX.Element {
  const [projectId, setProjectId] = useState<string>(defaultProjectId ?? projects[0]?.id ?? '')
  const sessions = sessionsByProject[projectId] ?? []
  const [target, setTarget] = useState<PromptTarget>(sessions[0]?.sessionId ?? 'new')
  const [mode, setMode] = useState<Mode>('plan')
  const [attachNote, setAttachNote] = useState(true)
  const [markTasks, setMarkTasks] = useState(true)
  const [openReview, setOpenReview] = useState(false)
  const [agents, setAgents] = useState<AgentInfo[]>([])
  const [agent, setAgent] = useState('')
  const [agentHow, setAgentHow] = useState<AgentHow>('session')
  const note = source.kind === 'note' ? source.note : null
  /** Spec do vault: undefined = conferindo; null = nota comum. */
  const specPath = source.kind === 'note' && source.origin !== 'project' ? source.note.path : null
  const [spec, setSpec] = useState<FeatureDetail | null | undefined>(specPath ? undefined : null)
  useEffect(() => {
    if (!specPath) return
    let alive = true
    void window.cockpit.sdd.spec(specPath).then(
      (s) => alive && setSpec(s),
      () => alive && setSpec(null)
    )
    return () => {
      alive = false
    }
  }, [specPath])
  // Specs antigas não têm registro de aprovação: seguem como nota comum, com aviso.
  const approved = Boolean(spec && !spec.legacy && spec.canImplement)
  const blocked = spec === undefined || Boolean(spec && !spec.legacy && !spec.canImplement)
  const generated = useMemo(
    () => (approved && specPath ? implementSpecPrompt(specPath) : source.kind === 'note' ? buildPrompt(source.note, mode, attachNote, markTasks, source.origin) : buildPrPrompt(source.pr, source.items, mode)),
    [source, mode, attachNote, markTasks, approved, specPath]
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
  const historyKey = source.kind === 'note' ? promptHistoryKey(source.note, source.origin) : null
  useEffect(() => {
    if (historyKey) void window.cockpit.prompts.history(historyKey).then(setHistory)
    textRef.current?.focus()
  }, [historyKey])

  // Agentes do projeto escolhido (usuário + projeto); agente que não existe nele volta ao padrão.
  useEffect(() => {
    let cancelled = false
    if (!projectId) return
    void window.cockpit.agents.list(projectId).then(
      (list) => {
        if (cancelled) return
        setAgents(list)
        setAgent((a) => (list.some((x) => x.name === a) ? a : ''))
      },
      () => !cancelled && setAgents([])
    )
    return () => {
      cancelled = true
    }
  }, [projectId])

  // Spec aprovada vai para o orquestrador, numa sessão só dele.
  useEffect(() => {
    if (!approved || !agents.some((a) => a.name === ORCHESTRATOR_AGENT)) return
    setAgent(ORCHESTRATOR_AGENT)
    setAgentHow('session')
    setTarget('new')
  }, [approved, agents])

  // Sessão já aberta não troca de agente: só dá para mencionar.
  const how: AgentHow = target === 'new' ? agentHow : 'mention'

  // A lista muda a cada aviso de estado do Claude; isso não pode desfazer a escolha.
  const targetProject = useRef(projectId)
  useEffect(() => {
    const ids = (sessionsByProject[projectId] ?? []).map((x) => x.sessionId)
    const changed = targetProject.current !== projectId
    targetProject.current = projectId
    setTarget((t) => nextTarget(t, ids, changed))
  }, [projectId, sessionsByProject])

  const send = (): void => {
    if (!projectId || !text.trim() || blocked) return
    if (historyKey) void window.cockpit.prompts.save(historyKey, { ts: Date.now(), projectId, text })
    const chosen = agent || null
    if (chosen && how === 'session') onSend(projectId, target, text, openReview, chosen)
    else onSend(projectId, target, withMention(text, chosen), openReview)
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
          {spec && !spec.legacy && !spec.canImplement && (
            <p className="sdd-box warn" role="alert">
              {spec.changedAfterApproval
                ? 'Esta spec mudou depois da aprovação. Aprove de novo na tela Features antes de implementar.'
                : 'Esta spec ainda não foi aprovada. Aprove na tela Features antes de implementar.'}
            </p>
          )}
          {spec?.legacy && <p className="sdd-box muted">Planejamento no formato antigo: não há aprovação registrada.</p>}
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
            {agents.length > 0 && (
              <div className="field">
                <span className="label">Agente</span>
                <div className="prompt-agent">
                  <select className="input" aria-label="Agente" value={agent} onChange={(e) => setAgent(e.target.value)}>
                    <option value="">padrão (sem agente)</option>
                    {agents.map((a) => (
                      <option key={a.name} value={a.name} title={a.description || undefined}>
                        @{a.name}
                        {a.scope === 'project' ? ' (projeto)' : ''}
                      </option>
                    ))}
                  </select>
                  {agent && (
                    <div className="seg" role="radiogroup" aria-label="Como usar o agente">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={how === 'session'}
                        className={how === 'session' ? 'on' : ''}
                        disabled={target !== 'new'}
                        title={target !== 'new' ? 'Sessão já aberta não troca de agente; escolha Nova sessão' : 'A sessão nova inteira roda como o agente (--agent)'}
                        onClick={() => setAgentHow('session')}
                      >
                        Sessão inteira
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={how === 'mention'}
                        className={how === 'mention' ? 'on' : ''}
                        title="O Claude delega só esta tarefa ao agente (@menção no prompt)"
                        onClick={() => setAgentHow('mention')}
                      >
                        Só esta tarefa
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
            {!approved && (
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
            )}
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
            {note && !approved && (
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
          <button type="button" className="btn btn-primary" disabled={!projectId || !text.trim() || blocked} onClick={send}>
            Enviar para o Claude
          </button>
        </div>
      </section>
    </div>
  )
}
