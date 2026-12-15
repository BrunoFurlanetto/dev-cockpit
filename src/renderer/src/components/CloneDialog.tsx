import { useEffect, useRef, useState } from 'react'
import type { CloneProgress } from '@shared/ipc'
import { parseCloneLink } from '@shared/cloneLink'
import { CloseIcon } from './Icons'

interface Props {
  projectsDir: string
  onCloned: (projectId: string) => void
  onClose: () => void
}

/** Clona um repositório do GitHub para a pasta de projetos a partir do link. */
export function CloneDialog({ projectsDir, onCloned, onClose }: Props): React.JSX.Element {
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [cloning, setCloning] = useState(false)
  const [progress, setProgress] = useState<CloneProgress | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const target = parseCloneLink(link)

  useEffect(() => window.cockpit.projects.onCloneProgress(setProgress), [])
  useEffect(() => {
    if (!cloning) inputRef.current?.focus()
  }, [cloning])

  const clone = async (): Promise<void> => {
    if (!target || cloning) return
    setCloning(true)
    setError('')
    setProgress(null)
    const r = await window.cockpit.projects
      .clone(link)
      .catch((e: unknown) => ({ ok: false as const, canceled: false, message: e instanceof Error ? e.message : String(e) }))
    if (r.ok) return onCloned(r.projectId)
    setCloning(false)
    if (!r.canceled) setError(r.message)
  }

  // Com clone em andamento, fechar exige cancelar antes (evita perder o download num clique fora).
  const close = (): void => {
    if (!cloning) onClose()
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Clonar do GitHub" onKeyDown={(e) => e.key === 'Escape' && close()}>
        <div className="modal-head">
          <span className="label">Clonar do GitHub</span>
          <button type="button" className="icon-btn" aria-label="Fechar" onClick={close} disabled={cloning}>
            <CloseIcon />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void clone()
          }}
        >
          <div className="modal-body">
            <label className="field">
              <span className="label">Link do repositório</span>
              <input
                ref={inputRef}
                className="input"
                value={link}
                onChange={(e) => {
                  setLink(e.target.value)
                  setError('')
                }}
                placeholder="https://github.com/dono/repositorio"
                disabled={cloning}
                spellCheck={false}
                autoComplete="off"
              />
              <span className="field-hint clone-hint">
                {target
                  ? `Vai para ${projectsDir.replace(/[\\/]+$/, '')}\\${target.repo}`
                  : link.trim()
                    ? 'Não parece um link de repositório do GitHub.'
                    : 'Repositórios privados usam o login do GitHub salvo no Git.'}
              </span>
            </label>
            {cloning && (
              <div className="clone-progress">
                <span role="status">{progress ? `${progress.phase}…` : 'Conectando ao GitHub…'}</span>
                {progress && <span>{progress.percent}%</span>}
                <progress max={100} value={progress?.percent} aria-label="Progresso do clone" />
              </div>
            )}
            {error && (
              <span className="form-error" role="alert">
                {error}
              </span>
            )}
          </div>
          <div className="setup-foot">
            <button type="button" className="btn" onClick={cloning ? () => window.cockpit.projects.cancelClone() : onClose}>
              cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={!target || cloning}>
              {cloning ? 'clonando…' : 'clonar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
