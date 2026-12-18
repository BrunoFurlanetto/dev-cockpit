import { useEffect, useRef, useState } from 'react'
import type { CloneProgress, CreateRepoResult } from '@shared/ipc'
import { validateRepoName } from '@shared/repoName'
import { CloseIcon } from './Icons'

interface Props {
  projectsDir: string
  onCreated: (projectId: string) => void
  onClose: () => void
}

/**
 * Cria um repositório na conta do GitHub e o clona para a pasta de projetos.
 * Se o repositório for criado mas o clone não terminar, o diálogo passa a
 * oferecer o link e "clonar de novo" em vez de criar outro.
 */
export function CreateRepoDialog({ projectsDir, onCreated, onClose }: Props): React.JSX.Element {
  const [name, setName] = useState('')
  const [isPrivate, setIsPrivate] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<CloneProgress | null>(null)
  /** Repositório já criado no GitHub cujo clone não terminou. */
  const [createdUrl, setCreatedUrl] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const invalid = name ? validateRepoName(name) : null
  const canSubmit = !busy && (createdUrl !== null || (name !== '' && invalid === null))

  useEffect(() => window.cockpit.projects.onCloneProgress(setProgress), [])
  useEffect(() => {
    if (!busy && !createdUrl) inputRef.current?.focus()
  }, [busy, createdUrl])

  const submit = async (): Promise<void> => {
    if (!canSubmit) return
    setBusy(true)
    setError('')
    setProgress(null)
    const fail = (e: unknown): CreateRepoResult => ({ ok: false, canceled: false, message: e instanceof Error ? e.message : String(e) })
    const r: CreateRepoResult = createdUrl
      ? await window.cockpit.projects.clone(createdUrl).catch(fail)
      : await window.cockpit.projects.createRepo(name, isPrivate).catch(fail)
    if (r.ok) return onCreated(r.projectId)
    setBusy(false)
    if (!createdUrl && 'repoUrl' in r && r.repoUrl) setCreatedUrl(r.repoUrl)
    setError(r.message)
  }

  // Com criação ou clone em andamento, fechar exige cancelar antes.
  const close = (): void => {
    if (!busy) onClose()
  }

  const dest = `${projectsDir.replace(/[\\/]+$/, '')}\\${name}`
  const hint = createdUrl
    ? `Repositório criado. Vai para ${dest}`
    : invalid
      ? invalid
      : name
        ? `${isPrivate ? 'Privado' : 'Público'}, na sua conta do GitHub. Vai para ${dest}`
        : 'Usa o login do GitHub salvo no Git. O repositório nasce com um README.'

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Novo repositório no GitHub" onKeyDown={(e) => e.key === 'Escape' && close()}>
        <div className="modal-head">
          <span className="label">Novo repositório no GitHub</span>
          <button type="button" className="icon-btn" aria-label="Fechar" onClick={close} disabled={busy}>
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
                ref={inputRef}
                className="input"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setError('')
                }}
                placeholder="meu-projeto"
                disabled={busy || createdUrl !== null}
                spellCheck={false}
                autoComplete="off"
                maxLength={120}
                aria-invalid={invalid !== null}
              />
              <span className="field-hint clone-hint">{hint}</span>
            </label>
            <label className="check-row">
              <input type="checkbox" checked={isPrivate} disabled={busy || createdUrl !== null} onChange={(e) => setIsPrivate(e.target.checked)} />
              Privado
            </label>
            {busy && (
              <div className="clone-progress">
                <span role="status">{progress ? `${progress.phase}…` : createdUrl ? 'Conectando ao GitHub…' : 'Criando no GitHub…'}</span>
                {progress && <span>{progress.percent}%</span>}
                <progress max={100} value={progress?.percent} aria-label="Progresso" />
              </div>
            )}
            {error && (
              <span className="form-error" role="alert">
                {error}
              </span>
            )}
            {createdUrl && !busy && (
              <button type="button" className="btn create-repo-link" onClick={() => window.cockpit.shell.openExternal(createdUrl)}>
                abrir no GitHub
              </button>
            )}
          </div>
          <div className="setup-foot">
            <button type="button" className="btn" onClick={busy ? () => window.cockpit.projects.cancelClone() : onClose}>
              cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
              {busy ? (progress || createdUrl ? 'clonando…' : 'criando…') : createdUrl ? 'clonar de novo' : 'criar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
