import { useCallback, useEffect, useRef, useState } from 'react'
import type { CaptureInfo } from '@shared/ipc'

const SAVED_MS = 700

/** Janela da captura rápida: uma linha de texto, o projeto e Enter. */
export function CaptureApp(): React.JSX.Element {
  const [info, setInfo] = useState<CaptureInfo | null>(null)
  const [projectId, setProjectId] = useState('')
  const [text, setText] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = useRef(false)

  // A janela é reaproveitada: cada abertura relê os projetos. O texto não enviado fica.
  const refresh = useCallback(() => {
    setMsg(null)
    inputRef.current?.focus()
    inputRef.current?.select()
    void window.cockpit.capture.info().then((i) => {
      setInfo(i)
      setProjectId(i.suggested ?? '')
    })
    void window.cockpit.config.get().then((c) => c && document.documentElement.style.setProperty('--accent', c.accent))
  }, [])

  useEffect(() => {
    refresh()
    return window.cockpit.capture.onShown(refresh)
  }, [refresh])

  const save = async (): Promise<void> => {
    if (!text.trim() || !projectId || busy.current) return
    busy.current = true
    const item = await window.cockpit.todos.add(projectId, text).catch(() => null)
    if (item) {
      setText('')
      setMsg({ ok: true, text: `✓ anotado em ${projectId}` })
      setTimeout(() => {
        busy.current = false
        window.cockpit.capture.close()
      }, SAVED_MS)
    } else {
      busy.current = false
      setMsg({ ok: false, text: 'não foi possível anotar' })
    }
  }

  return (
    <form
      className="capture"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={(e) => e.key === 'Escape' && window.cockpit.capture.close()}
    >
      <div className="capture-line">
        <span className="todo-plus" aria-hidden="true">
          +
        </span>
        <input
          ref={inputRef}
          className="capture-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="nova tarefa"
          aria-label="Nova tarefa"
          maxLength={500}
          autoFocus
        />
      </div>
      <div className="capture-foot">
        <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Projeto">
          {info?.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <span className={`capture-msg ${msg ? (msg.ok ? 'ok' : 'fail') : ''}`} role="status">
          {msg?.text ?? (info && info.projects.length === 0 ? 'nenhum projeto na pasta' : 'Enter anota · Tab projeto · Esc fecha')}
        </span>
      </div>
    </form>
  )
}
