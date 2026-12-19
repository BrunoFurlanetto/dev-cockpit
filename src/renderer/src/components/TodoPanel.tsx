import { useEffect, useRef, useState } from 'react'
import type { TodoItem } from '@shared/ipc'
import { usePomodoro, usePomodoroCounts } from '../usePomodoro'
import { ChevronIcon, CloseIcon } from './Icons'
import { FocusButton, PomodoroCount } from './TodayView'

interface Props {
  projectId: string
  collapsed: boolean
  style: React.CSSProperties
  /** Abas do painel (Docker / To-do), desenhadas no cabeçalho. */
  tabs: React.ReactNode
  onToggleCollapse: () => void
  onPendingChange: (pending: number) => void
}

function TodoRow({
  item,
  pomodoros,
  focusing,
  onFocus,
  onToggle,
  onEdit,
  onDelete,
  dragProps
}: {
  item: TodoItem
  pomodoros: number | undefined
  focusing: boolean
  onFocus: () => void
  onToggle: () => void
  onEdit: (text: string) => void
  onDelete: () => void
  dragProps: React.HTMLAttributes<HTMLDivElement> & { draggable?: boolean }
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(item.text)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editing) {
      setDraft(item.text)
      setTimeout(() => inputRef.current?.select(), 0)
    }
  }, [editing, item.text])

  const commit = (): void => {
    const t = draft.trim()
    if (t && t !== item.text) onEdit(t)
    setEditing(false)
  }

  return (
    <div className={`todo-row ${item.done ? 'done' : ''} ${focusing ? 'focusing' : ''}`} data-todo={item.text} {...dragProps}>
      <button
        className="todo-check"
        role="checkbox"
        aria-checked={item.done}
        aria-label={item.done ? `Reabrir "${item.text}"` : `Concluir "${item.text}"`}
        onClick={onToggle}
      >
        {item.done ? '☑' : '☐'}
      </button>
      {editing ? (
        <input
          ref={inputRef}
          className="todo-edit"
          value={draft}
          aria-label="Editar tarefa"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            if (e.key === 'Escape') setEditing(false)
          }}
        />
      ) : (
        <span className="todo-text" onDoubleClick={() => !item.done && setEditing(true)} title={item.done ? undefined : 'Duplo clique para editar'}>
          {item.text}
        </span>
      )}
      <PomodoroCount n={pomodoros} />
      {!item.done && <FocusButton text={item.text} onClick={onFocus} />}
      <button className="todo-del" aria-label={`Apagar "${item.text}"`} title="Apagar" onClick={onDelete}>
        <CloseIcon size={9} />
      </button>
    </div>
  )
}

export function TodoPanel({ projectId, collapsed, style, tabs, onToggleCollapse, onPendingChange }: Props): React.JSX.Element {
  const [items, setItems] = useState<TodoItem[] | null>(null)
  const [draft, setDraft] = useState('')
  const [showDone, setShowDone] = useState(false)
  const dragId = useRef<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)

  useEffect(() => {
    const load = (): void => void window.cockpit.todos.get(projectId).then(setItems)
    load()
    // Só mudanças de fora do painel: as dele já estão na tela.
    return window.cockpit.todos.onChanged((c) => {
      if (c.projectId === projectId && c.source === 'op') load()
    })
  }, [projectId])
  const pomodoro = usePomodoro()
  const pomodoros = usePomodoroCounts(pomodoro)

  const pendingCb = useRef(onPendingChange)
  pendingCb.current = onPendingChange
  const pendingCount = items?.filter((t) => !t.done).length ?? 0
  useEffect(() => {
    if (items) pendingCb.current(pendingCount)
  }, [items, pendingCount])

  /** Atualiza a lista na tela e salva (o main devolve a versão saneada). */
  const update = (next: TodoItem[]): void => {
    setItems(next)
    void window.cockpit.todos.set(projectId, next)
  }

  const add = (): void => {
    const text = draft.trim()
    if (!text || !items) return
    update([...items, { id: crypto.randomUUID(), text, done: false, createdAt: Date.now(), doneAt: null }])
    setDraft('')
  }

  const pending = items?.filter((t) => !t.done) ?? []
  const done = (items?.filter((t) => t.done) ?? []).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))

  /** Arrastar para reordenar as pendentes. */
  const dragProps = (t: TodoItem): React.HTMLAttributes<HTMLDivElement> & { draggable?: boolean } =>
    t.done
      ? {}
      : {
          draggable: true,
          onDragStart: (e) => {
            dragId.current = t.id
            e.dataTransfer.effectAllowed = 'move'
          },
          onDragOver: (e) => {
            if (!dragId.current || dragId.current === t.id) return
            e.preventDefault()
            setDropTarget(t.id)
          },
          onDragLeave: () => setDropTarget((d) => (d === t.id ? null : d)),
          onDrop: (e) => {
            e.preventDefault()
            const from = dragId.current
            dragId.current = null
            setDropTarget(null)
            if (!from || !items || from === t.id) return
            const list = [...items]
            const moving = list.splice(
              list.findIndex((x) => x.id === from),
              1
            )[0]
            list.splice(
              list.findIndex((x) => x.id === t.id),
              0,
              moving
            )
            update(list)
          },
          onDragEnd: () => {
            dragId.current = null
            setDropTarget(null)
          },
          className: dropTarget === t.id ? 'drop-target' : undefined
        }

  const row = (t: TodoItem): React.JSX.Element => {
    const dp = dragProps(t)
    const { className: dropClass, ...rest } = dp
    return (
      <div key={t.id} className={dropClass}>
        <TodoRow
          item={t}
          pomodoros={pomodoros[t.id]}
          focusing={pomodoro.phase === 'focus' && pomodoro.todoId === t.id}
          onFocus={() => window.cockpit.pomodoro.start(projectId, t.id)}
          dragProps={rest}
          onToggle={() => items && update(items.map((x) => (x.id === t.id ? { ...x, done: !x.done, doneAt: x.done ? null : Date.now() } : x)))}
          onEdit={(text) => items && update(items.map((x) => (x.id === t.id ? { ...x, text } : x)))}
          onDelete={() => items && update(items.filter((x) => x.id !== t.id))}
        />
      </div>
    )
  }

  return (
    <section className={`panel side-panel ${collapsed ? 'collapsed' : ''}`} style={style}>
      <div className="panel-header">
        {tabs}
        <span className="panel-sub">{pendingCount ? `${pendingCount} ${pendingCount === 1 ? 'pendente' : 'pendentes'}` : 'tudo em dia'}</span>
        <div style={{ flex: 1 }} />
        {!collapsed && done.length > 0 && (
          <button className="mini-btn" onClick={() => items && update(items.filter((t) => !t.done))} title="Apagar as tarefas concluídas">
            limpar concluídas
          </button>
        )}
        <button className="icon-btn" aria-label={collapsed ? 'Expandir painel' : 'Recolher painel'} aria-expanded={!collapsed} onClick={onToggleCollapse}>
          <ChevronIcon up={collapsed} />
        </button>
      </div>
      {!collapsed && (
        <div className="todo-body">
          <form
            className="todo-add"
            onSubmit={(e) => {
              e.preventDefault()
              add()
            }}
          >
            <span className="todo-plus" aria-hidden="true">
              +
            </span>
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="nova tarefa (Enter adiciona)" aria-label="Nova tarefa" maxLength={500} />
          </form>
          <div className="todo-list">
            {items === null ? null : pending.length === 0 && done.length === 0 ? (
              <div className="vault-empty center">Nenhuma tarefa neste projeto.</div>
            ) : (
              <>
                {pending.map(row)}
                {done.length > 0 && (
                  <>
                    <button className="todo-done-toggle" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
                      {showDone ? '▾' : '▸'} Concluídas ({done.length})
                    </button>
                    {showDone && done.map(row)}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
