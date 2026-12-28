import { useState } from 'react'
import { validateRepoName } from '@shared/repoName'
import { CloseIcon } from './Icons'

interface Props {
  projectsDir: string
  onCreated: (projectId: string) => void
  onClose: () => void
}

/** Cria a pasta e abre a entrevista; repositório, notas e CLAUDE.md nascem no fim dela. */
export function NewProjectDialog({ projectsDir, onCreated, onClose }: Props): React.JSX.Element {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const invalid = name ? (validateRepoName(name)?.replace('do repositório', 'do projeto') ?? null) : null

  const submit = async (): Promise<void> => {
    if (busy || !name || invalid) return
    setBusy(true)
    const r = await window.cockpit.projects.createLocal(name).catch(() => ({ ok: false, message: 'Não foi possível criar a pasta.' }))
    if (r.ok) return onCreated(name)
    setBusy(false)
    setError(r.message)
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Novo projeto" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="modal-head">
          <span className="label">Novo projeto</span>
          <button type="button" className="icon-btn" aria-label="Fechar" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="modal-body">
            <label className="field">
              <span className="label">Nome</span>
              <input
                className="input"
                autoFocus
                value={name}
                placeholder="meu-projeto"
                spellCheck={false}
                autoComplete="off"
                maxLength={120}
                aria-invalid={invalid !== null}
                onChange={(e) => {
                  setName(e.target.value)
                  setError('')
                }}
              />
              <span className="field-hint clone-hint">
                {invalid ?? (name ? `Cria ${projectsDir.replace(/[\\/]+$/, '')}\\${name} e começa a entrevista com o Claude. A cada fase aprovada, o rascunho é salvo no vault.` : 'Cria uma pasta vazia e começa a entrevista por fases com o Claude.')}
              </span>
            </label>
            {error && (
              <span className="form-error" role="alert">
                {error}
              </span>
            )}
          </div>
          <div className="setup-foot">
            <button type="button" className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || !name || invalid !== null}>
              Criar e começar
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
