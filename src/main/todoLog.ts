import type { TodoItem } from '@shared/ipc'

/** Tarefa concluída que saiu da lista ("limpar concluídas" ou apagada). */
export interface DoneLogItem {
  projectId: string
  id: string
  text: string
  doneAt: number
}

const MAX_LOG = 5000

/** Guarda as concluídas que somem entre `before` e `after`; devolve o mesmo array se nada mudou. */
export function archiveRemoved(projectId: string, before: TodoItem[], after: TodoItem[], log: DoneLogItem[]): DoneLogItem[] {
  const kept = new Set(after.map((t) => t.id))
  const gone = before
    .filter((t) => t.done && t.doneAt !== null && !kept.has(t.id))
    .map((t) => ({ projectId, id: t.id, text: t.text, doneAt: t.doneAt! }))
  return gone.length ? [...log, ...gone].slice(-MAX_LOG) : log
}

/** Concluídas em [from, to), por projeto: as da lista atual e as já removidas. */
export function doneBetween(todos: Record<string, TodoItem[]>, log: DoneLogItem[], from: number, to: number): DoneLogItem[] {
  const current = Object.entries(todos).flatMap(([projectId, list]) =>
    list.filter((t) => t.done && t.doneAt !== null).map((t) => ({ projectId, id: t.id, text: t.text, doneAt: t.doneAt! }))
  )
  return [...log, ...current].filter((t) => t.doneAt >= from && t.doneAt < to).sort((a, b) => a.doneAt - b.doneAt)
}
