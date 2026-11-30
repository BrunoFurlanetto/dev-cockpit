import { useEffect, useRef, useState } from 'react'
import type { CommandId, ProjectCommand } from '@shared/ipc'
import { CloseIcon } from './Icons'

export interface CommandState {
  running: boolean
  /** Porta detectada na saída (servidor ouvindo). */
  port: string | null
}

interface Props {
  commands: ProjectCommand[]
  detected: string[]
  states: Record<CommandId, CommandState>
  onRun: (c: ProjectCommand) => void
  onStop: (c: ProjectCommand) => void
  onAdd: (label: string, command: string) => Promise<void>
  onRemove: (c: ProjectCommand) => void
}

const PlayIcon = (): React.JSX.Element => (
  <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M6 4l14 8-14 8z" />
  </svg>
)

function AddCommandDialog({ onSave, onClose }: { onSave: (label: string, command: string) => Promise<void>; onClose: () => void }): React.JSX.Element {
  const [label, setLabel] = useState('')
  const [command, setCommand] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const firstRef = useRef<HTMLInputElement>(null)

  useEffect(() => firstRef.current?.focus(), [])

  const save = async (): Promise<void> => {
    if (!label.trim() || !command.trim()) {
      setError('Preencha nome e comando.')
      return
    }
    setSaving(true)
    try {
      await onSave(label.trim(), command.trim())
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal"
        role="dialog"
        aria-label="Adicionar comando"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="modal-head">
          <span className="label">Novo comando</span>
          <button type="button" className="icon-btn" aria-label="Fechar" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <div className="modal-body">
          <label className="field">
            <span className="label">Nome do botão</span>
            <input ref={firstRef} className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="celery" maxLength={40} spellCheck={false} />
          </label>
          <label className="field">
            <span className="label">Comando</span>
            <input
              className="input"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="celery -A config worker -l info"
              spellCheck={false}
            />
            <span className="field-hint">Roda no PowerShell, na pasta do projeto, numa aba própria.</span>
          </label>
        </div>
        <div className="setup-foot">
          {error && <span className="form-error">{error}</span>}
          <button type="button" className="btn" onClick={onClose}>
            cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            adicionar
          </button>
        </div>
      </form>
    </div>
  )
}

export function CommandStrip({ commands, detected, states, onRun, onStop, onAdd, onRemove }: Props): React.JSX.Element {
  const [adding, setAdding] = useState(false)

  return (
    <div className="command-strip">
      <span className="label strip-label">Comandos</span>
      <div className="strip-buttons">
        {commands.map((c) => {
          const st = states[c.id]
          const running = !!st?.running
          return (
            <span key={c.id} className={`cmd ${running ? 'running' : ''}`}>
              <button
                className="cmd-main"
                data-command={c.id}
                title={running ? `${c.command} · rodando (clique para ver a aba)` : c.source === 'custom' ? `${c.command} · clique direito para remover` : c.command}
                onClick={() => onRun(c)}
                onContextMenu={(e) => {
                  if (c.source !== 'custom') return
                  e.preventDefault()
                  onRemove(c)
                }}
              >
                {running ? <span className="cmd-dot" /> : <PlayIcon />}
                {c.label}
                {running && st.port ? ` :${st.port}` : ''}
              </button>
              {running && (
                <button className="cmd-stop" aria-label={`Parar ${c.label}`} title="Parar" onClick={() => onStop(c)}>
                  <CloseIcon size={8} />
                </button>
              )}
            </span>
          )
        })}
        <button className="cmd-add" aria-label="Adicionar comando" title="Adicionar comando personalizado" onClick={() => setAdding(true)}>
          +
        </button>
      </div>
      <span className="strip-detected">{detected.length ? `detectados: ${detected.join(' · ')}` : 'nenhum comando detectado'}</span>
      {adding && <AddCommandDialog onSave={onAdd} onClose={() => setAdding(false)} />}
    </div>
  )
}
