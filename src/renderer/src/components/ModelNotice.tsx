import { useCallback, useEffect, useState } from 'react'
import type { AgentModelItem, AgentModelNotice } from '@shared/ipc'
import type { NewestModels } from '@shared/models'
import { CloseIcon } from './Icons'

interface Props {
  /** Projeto ativo (agentes do projeto entram na varredura). */
  projectId: string | null
}

const version = (n: NewestModels, f: 'opus' | 'sonnet'): string => `${n[f][0]}.${n[f][1]}`
const scopeLabel = (i: AgentModelItem): string => (i.scope === 'user' ? 'usuário' : 'projeto')

/**
 * Aviso de agentes fixados num Opus/Sonnet antigo. Você escolhe quais trocam pelo
 * alias (que acompanha sempre o mais novo); "agora não" esconde por 7 dias.
 */
export function ModelNotice({ projectId }: Props): React.JSX.Element | null {
  const [notice, setNotice] = useState<AgentModelNotice | null>(null)
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)

  const load = useCallback(() => {
    void window.cockpit.agents.models(projectId).then(setNotice, () => setNotice(null))
  }, [projectId])
  useEffect(load, [load])
  useEffect(() => window.cockpit.agents.onModelsChanged(load), [load])
  // Arquivo de agente editado por fora: reconfere quando a janela volta ao foco.
  useEffect(() => {
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])

  useEffect(() => {
    if (!done) return
    const t = setTimeout(() => setDone(null), 12_000)
    return () => clearTimeout(t)
  }, [done])

  const items = notice?.items ?? []
  const patchable = items.filter((i) => i.patch.kind === 'patch')

  const review = (): void => {
    setSelected(new Set(patchable.map((i) => i.path)))
    setOpen(true)
  }
  const snooze = async (): Promise<void> => {
    const until = await window.cockpit.agents.snoozeModels()
    setNotice((n) => (n ? { ...n, snoozedUntil: until } : n))
    setOpen(false)
  }
  const apply = async (): Promise<void> => {
    setBusy(true)
    const r = await window.cockpit.agents.applyModels(projectId, [...selected])
    setBusy(false)
    setOpen(false)
    setDone(`${r.applied} ${r.applied === 1 ? 'agente passou' : 'agentes passaram'} a usar o alias${r.skipped.length ? ` · ${r.skipped.length} ignorado(s)` : ''}.`)
    load()
  }
  const undo = async (): Promise<void> => {
    const r = await window.cockpit.agents.undo()
    setDone(r.restored ? `${r.restored} ${r.restored === 1 ? 'arquivo restaurado' : 'arquivos restaurados'}.` : 'Nada para desfazer.')
    load()
  }

  const show = notice !== null && items.length > 0 && Date.now() >= notice.snoozedUntil

  return (
    <>
      {done ? (
        <div className="model-notice" role="status">
          <span className="toast-dot" />
          <span className="model-notice-msg">{done}</span>
          <button className="toast-action" onClick={() => void undo()}>
            desfazer
          </button>
          <button className="icon-btn" aria-label="Fechar aviso" onClick={() => setDone(null)}>
            <CloseIcon />
          </button>
        </div>
      ) : show ? (
        <div className="model-notice" role="status">
          <span className="toast-dot model-notice-dot" />
          <span className="model-notice-msg">
            {items.length} {items.length === 1 ? 'agente está fixo' : 'agentes estão fixos'} num modelo antigo · Opus {version(notice.newest, 'opus')} e Sonnet{' '}
            {version(notice.newest, 'sonnet')} disponíveis
          </span>
          <button className="toast-action" onClick={review}>
            revisar
          </button>
          <button className="toast-action" onClick={() => void snooze()} title="Esconde este aviso por 7 dias">
            lembrar em 7 dias
          </button>
        </div>
      ) : null}

      {open && notice && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <section className="modal model-modal" role="dialog" aria-label="Modelos dos agentes" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
            <div className="modal-head">
              <span className="prompt-heading">Modelos dos agentes</span>
              <button className="icon-btn" aria-label="Fechar" onClick={() => setOpen(false)}>
                <CloseIcon />
              </button>
            </div>
            <div className="modal-body">
              <span className="field-hint">
                Estes agentes estão fixos numa versão antiga. Trocar pelo alias (<code>opus</code> / <code>sonnet</code>) faz o Claude Code usar sempre o
                mais novo da família. Só a linha <code>model:</code> muda; um backup fica salvo e dá para desfazer.
              </span>
              <ul className="model-list">
                {items.map((i) => (
                  <li key={i.path}>
                    <label title={i.path}>
                      <input
                        type="checkbox"
                        disabled={i.patch.kind !== 'patch'}
                        checked={selected.has(i.path)}
                        onChange={(e) =>
                          setSelected((s) => {
                            const next = new Set(s)
                            if (e.target.checked) next.add(i.path)
                            else next.delete(i.path)
                            return next
                          })
                        }
                      />
                      <span className="model-agent">
                        @{i.name} <span className="model-scope">{scopeLabel(i)}</span>
                      </span>
                      {i.patch.kind === 'patch' ? (
                        <code className="model-change">
                          {i.patch.from} → {i.patch.to}
                        </code>
                      ) : (
                        <span className="model-scope">{i.patch.from} · editar à mão (comentário na linha)</span>
                      )}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
            <div className="setup-foot">
              <button type="button" className="btn" onClick={() => void snooze()}>
                agora não (7 dias)
              </button>
              <button type="button" className="btn btn-primary" disabled={busy || selected.size === 0} onClick={() => void apply()}>
                trocar {selected.size} pelo alias
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  )
}
