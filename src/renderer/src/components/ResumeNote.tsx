import { useState } from 'react'
import type { ResumeNote } from '@shared/ipc'
import { relativeTime } from '../format'
import { CloseIcon } from './Icons'

interface DialogProps {
  projectName: string
  /** Fechando o projeto, ou só editando a nota. */
  closing: boolean
  initial: string
  onConfirm: (text: string) => void
  onCancel: () => void
}

/** "Onde parei?": aparece ao fechar um projeto e também pela paleta. */
export function ResumeNoteDialog({ projectName, closing, initial, onConfirm, onCancel }: DialogProps): React.JSX.Element {
  const [text, setText] = useState(initial)
  const title = closing ? `Fechar ${projectName}` : `Onde parei · ${projectName}`
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault()
          onConfirm(text)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel()
          if (e.key === 'Enter' && e.ctrlKey) onConfirm(text)
        }}
      >
        <div className="modal-head">
          <span className="label">{title}</span>
          <button type="button" className="icon-btn" aria-label="Cancelar" onClick={onCancel}>
            <CloseIcon />
          </button>
        </div>
        <div className="modal-body">
          {closing && <span className="resume-warn">As sessões de terminal deste projeto serão encerradas.</span>}
          <label className="field">
            <span className="label">Onde parei (opcional)</span>
            <textarea
              className="input"
              rows={3}
              value={text}
              autoFocus
              maxLength={2000}
              onChange={(e) => setText(e.target.value)}
              placeholder="ex.: falta testar o upload com arquivo grande"
            />
            <span className="field-hint">Aparece no topo do projeto quando você voltar. Ctrl Enter confirma.</span>
          </label>
        </div>
        <div className="setup-foot">
          <button type="button" className="btn" onClick={onCancel}>
            cancelar
          </button>
          <button type="submit" className="btn btn-primary">
            {closing ? 'fechar projeto' : 'salvar'}
          </button>
        </div>
      </form>
    </div>
  )
}

export function ResumeBanner({ note, onEdit, onDismiss }: { note: ResumeNote; onEdit: () => void; onDismiss: () => void }): React.JSX.Element {
  return (
    <div className="model-notice resume-banner" role="note">
      <span className="label">Onde parei · {relativeTime(note.ts)}</span>
      <span className="resume-text" title={note.text}>
        {note.text}
      </span>
      <button className="mini-btn" onClick={onEdit}>
        editar
      </button>
      <button className="mini-btn" onClick={onDismiss} title="Apaga a nota">
        já retomei
      </button>
    </div>
  )
}
