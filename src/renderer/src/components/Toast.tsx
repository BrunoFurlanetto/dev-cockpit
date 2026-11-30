import { useEffect, useState } from 'react'
import { CloseIcon } from './Icons'

interface Props {
  message: string
  action?: { label: string; onClick: () => void }
  onDismiss: () => void
  /** Some sozinho depois deste tempo (pausa enquanto o mouse estiver em cima). */
  timeoutMs?: number
}

export function Toast({ message, action, onDismiss, timeoutMs = 10_000 }: Props): React.JSX.Element {
  const [hover, setHover] = useState(false)

  useEffect(() => {
    if (hover) return
    const t = setTimeout(onDismiss, timeoutMs)
    return () => clearTimeout(t)
  }, [hover, onDismiss, timeoutMs])

  return (
    <div
      className="toast"
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <span className="toast-dot" />
      <span className="toast-msg">{message}</span>
      {action && (
        <button className="toast-action" onClick={action.onClick}>
          {action.label}
        </button>
      )}
      <button className="icon-btn" aria-label="Fechar aviso" onClick={onDismiss}>
        <CloseIcon />
      </button>
    </div>
  )
}
