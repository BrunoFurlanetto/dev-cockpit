/** Mantém só os itens selecionados que ainda existem; devolve o mesmo Set se nada saiu (sem re-render). */
export function pruneSelection(checked: Set<string>, validIds: Iterable<string>): Set<string> {
  const valid = new Set(validIds)
  let removed = false
  for (const id of checked) if (!valid.has(id)) removed = true
  if (!removed) return checked
  return new Set([...checked].filter((id) => valid.has(id)))
}
