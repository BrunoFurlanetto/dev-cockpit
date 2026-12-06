import { useEffect, useRef, useState } from 'react'
import type { SshServer, SshServerList } from '@shared/ipc'
import { CloseIcon } from './Icons'

interface Props {
  projectId: string
  onConnect: (server: SshServer) => void
  onClose: () => void
}

interface Draft {
  id?: string
  label: string
  user: string
  host: string
  port: string
  password: string
  clearPassword: boolean
  hadPassword: boolean
}

const EMPTY: Draft = { label: '', user: '', host: '', port: '22', password: '', clearPassword: false, hadPassword: false }

const errorText = (e: unknown): string =>
  e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e)

/** Servidores SSH do projeto: conectar, cadastrar, editar e remover. */
export function SshDialog({ projectId, onConnect, onClose }: Props): React.JSX.Element {
  const [data, setData] = useState<SshServerList | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const firstRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void window.cockpit.ssh.list(projectId).then((r) => {
      setData(r)
      if (r.servers.length === 0) setDraft({ ...EMPTY })
    })
  }, [projectId])

  useEffect(() => {
    if (draft) firstRef.current?.focus()
  }, [draft?.id, draft === null]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<Draft>): void => setDraft((d) => (d ? { ...d, ...patch } : d))

  const save = async (): Promise<void> => {
    if (!draft) return
    setSaving(true)
    setError('')
    // string = salvar/trocar; null = apagar; undefined = manter.
    const password = draft.password ? draft.password : draft.clearPassword ? null : draft.id ? undefined : null
    try {
      const r = await window.cockpit.ssh.save(
        projectId,
        { id: draft.id, label: draft.label, user: draft.user, host: draft.host, port: Number(draft.port) },
        password
      )
      setData(r)
      setDraft(null)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (s: SshServer): Promise<void> => {
    if (!window.confirm(`Remover o servidor "${s.label}"${s.hasPassword ? ' e a senha salva' : ''}?`)) return
    setData(await window.cockpit.ssh.remove(projectId, s.id))
  }

  const canStore = data?.canStorePassword ?? false

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal ssh-modal" role="dialog" aria-label="Servidores SSH" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="modal-head">
          <span className="label">Servidores SSH</span>
          <button type="button" className="icon-btn" aria-label="Fechar" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>

        {!draft && (
          <div className="modal-body">
            {data?.servers.length ? (
              <ul className="ssh-list">
                {data.servers.map((s) => (
                  <li key={s.id} className="ssh-item">
                    <div className="ssh-info">
                      <span className="ssh-label">{s.label}</span>
                      <span className="ssh-target">
                        {s.user}@{s.host}
                        {s.port !== 22 ? `:${s.port}` : ''} · {s.hasPassword ? 'senha salva (cifrada)' : 'chave/agente ou digitar senha'}
                      </span>
                    </div>
                    <button type="button" className="btn btn-primary" onClick={() => onConnect(s)}>
                      conectar
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        setDraft({ id: s.id, label: s.label, user: s.user, host: s.host, port: String(s.port), password: '', clearPassword: false, hadPassword: s.hasPassword })
                      }
                    >
                      editar
                    </button>
                    <button type="button" className="icon-btn" aria-label={`Remover ${s.label}`} title="Remover" onClick={() => void remove(s)}>
                      <CloseIcon size={10} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="field-hint">Nenhum servidor cadastrado.</span>
            )}
          </div>
        )}

        {draft && (
          <form
            className="modal-body"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <label className="field">
              <span className="label">Nome</span>
              <input ref={firstRef} className="input" value={draft.label} onChange={(e) => set({ label: e.target.value })} placeholder="produção" maxLength={40} spellCheck={false} />
            </label>
            <div className="ssh-row">
              <label className="field">
                <span className="label">Usuário</span>
                <input className="input" value={draft.user} onChange={(e) => set({ user: e.target.value })} placeholder="deploy" spellCheck={false} autoComplete="off" />
              </label>
              <label className="field ssh-host">
                <span className="label">Host</span>
                <input className="input" value={draft.host} onChange={(e) => set({ host: e.target.value })} placeholder="app.exemplo.com" spellCheck={false} autoComplete="off" />
              </label>
              <label className="field ssh-port">
                <span className="label">Porta</span>
                <input className="input" value={draft.port} onChange={(e) => set({ port: e.target.value.replace(/\D/g, '').slice(0, 5) })} inputMode="numeric" />
              </label>
            </div>
            <label className="field">
              <span className="label">Senha (opcional)</span>
              <input
                className="input"
                type="password"
                value={draft.password}
                onChange={(e) => set({ password: e.target.value, clearPassword: false })}
                placeholder={!canStore ? 'indisponível: criptografia do sistema desligada' : draft.hadPassword ? 'senha salva · deixe vazio para manter' : 'deixe vazio para usar chave SSH'}
                disabled={!canStore}
                autoComplete="new-password"
              />
              <span className="field-hint">
                {canStore
                  ? 'Cifrada com a proteção de dados do Windows (DPAPI), só legível pelo seu usuário. É digitada pelo cockpit no prompt do ssh e nunca aparece na tela. Mais seguro ainda: chave SSH, sem senha.'
                  : 'Sem criptografia do sistema a senha não é salva: use chave SSH ou digite a senha ao conectar.'}
              </span>
            </label>
            {draft.hadPassword && (
              <label className="check-row">
                <input type="checkbox" checked={draft.clearPassword} onChange={(e) => set({ clearPassword: e.target.checked, password: '' })} />
                <span>Apagar a senha salva</span>
              </label>
            )}
            <div className="setup-foot ssh-foot">
              {error && <span className="form-error">{error}</span>}
              <button type="button" className="btn" onClick={() => (data?.servers.length ? setDraft(null) : onClose())}>
                cancelar
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                salvar
              </button>
            </div>
          </form>
        )}

        {!draft && (
          <div className="setup-foot">
            <button type="button" className="btn" onClick={() => setDraft({ ...EMPTY })}>
              + servidor
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
