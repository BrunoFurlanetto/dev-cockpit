import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { normalize } from '../format'

export type PaletteGroup = 'command' | 'project' | 'note' | 'action'

export interface PaletteItem {
  id: string
  group: PaletteGroup
  label: string
  /** Texto extra usado na busca (não exibido). */
  keywords?: string
  icon: string
  meta?: string
  shortcut?: string
  disabled?: boolean
  run: () => void
}

interface Props {
  items: PaletteItem[]
  recent: string[]
  onUsed: (id: string) => void
  onClose: () => void
}

const GROUP_TITLE: Record<PaletteGroup, string> = {
  command: 'Comandos do projeto',
  project: 'Projetos',
  note: 'Notas',
  action: 'Ações'
}
const GROUP_ORDER: PaletteGroup[] = ['command', 'project', 'note', 'action']
const PREFIX: Record<string, PaletteGroup> = { '@': 'project', '#': 'note', '>': 'command' }
const PER_GROUP = 8
const PER_GROUP_EMPTY = 6

/** Busca difusa: subsequência, com bônus para início de palavra, sequência e prefixo. */
export function fuzzyScore(query: string, text: string): number {
  const q = query.replace(/\s+/g, '')
  if (!q) return 0
  let from = 0
  let prev = -2
  let first = -1
  let score = 0
  for (const ch of q) {
    const idx = text.indexOf(ch, from)
    if (idx < 0) return -1
    if (first < 0) first = idx
    score += 1
    if (idx === prev + 1) score += 3
    if (idx === 0 || /[\s\-_:/.·]/.test(text[idx - 1])) score += 4
    prev = idx
    from = idx + 1
  }
  const plain = query.trim()
  if (text.startsWith(plain)) score += 12
  else if (text.includes(plain)) score += 6
  return score - first * 0.1 - text.length * 0.01
}

interface Section {
  title: string
  items: PaletteItem[]
}

export function Palette({ items, recent, onUsed, onClose }: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => inputRef.current?.focus(), [])

  const prefixGroup = PREFIX[query[0] ?? '']
  const term = normalize((prefixGroup ? query.slice(1) : query).trim())

  const sections = useMemo<Section[]>(() => {
    const pool = prefixGroup ? items.filter((i) => i.group === prefixGroup) : items
    if (!term) {
      const out: Section[] = []
      if (!prefixGroup) {
        const rec = recent.map((id) => pool.find((i) => i.id === id && !i.disabled)).filter((i): i is PaletteItem => !!i).slice(0, 5)
        if (rec.length) out.push({ title: 'Recentes', items: rec })
        const used = new Set(rec.map((i) => i.id))
        for (const g of GROUP_ORDER) {
          const list = pool.filter((i) => i.group === g && !used.has(i.id)).slice(0, PER_GROUP_EMPTY)
          if (list.length) out.push({ title: GROUP_TITLE[g], items: list })
        }
      } else {
        const list = pool.slice(0, 30)
        if (list.length) out.push({ title: GROUP_TITLE[prefixGroup], items: list })
      }
      return out
    }
    const scored = pool
      .map((i) => ({ i, s: Math.max(fuzzyScore(term, normalize(i.label)), fuzzyScore(term, normalize(`${i.label} ${i.keywords ?? ''}`)) - 2) }))
      .filter((x) => x.s >= 0 && !x.i.disabled)
    const out: Section[] = []
    for (const g of GROUP_ORDER) {
      const list = scored
        .filter((x) => x.i.group === g)
        .sort((a, b) => b.s - a.s)
        .slice(0, prefixGroup ? 30 : PER_GROUP)
        .map((x) => x.i)
      if (list.length) out.push({ title: GROUP_TITLE[g], items: list })
    }
    // Grupo com o melhor resultado primeiro.
    const best = (sec: Section): number => Math.max(...sec.items.map((i) => scored.find((x) => x.i === i)?.s ?? 0))
    return out.sort((a, b) => best(b) - best(a))
  }, [items, recent, term, prefixGroup])

  const flat = sections.flatMap((s) => s.items)
  const selectable = flat.filter((i) => !i.disabled)

  useEffect(() => setIndex(0), [query])

  useLayoutEffect(() => {
    listRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index, sections])

  const execute = (item: PaletteItem | undefined): void => {
    if (!item || item.disabled) return
    onUsed(item.id)
    onClose()
    // Executa depois de fechar, para o foco voltar ao lugar certo.
    setTimeout(item.run, 0)
  }

  const selectedItem = selectable[Math.min(index, selectable.length - 1)]

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="palette" role="dialog" aria-label="Paleta de comandos">
        <label className="palette-input">
          <span className="palette-prompt" aria-hidden="true">{prefixGroup ? '' : '>'}</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="buscar comando, projeto ou ação"
            aria-label="Buscar comando, projeto ou nota"
            spellCheck={false}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
              } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                setIndex((i) => Math.min(i + 1, Math.max(0, selectable.length - 1)))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setIndex((i) => Math.max(i - 1, 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                execute(selectedItem)
              }
            }}
          />
          <span className="kbd">esc</span>
        </label>
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {sections.length === 0 ? (
            <div className="palette-empty">Nada encontrado.</div>
          ) : (
            sections.map((sec) => (
              <div key={sec.title} role="group" aria-label={sec.title}>
                <div className="palette-group">{sec.title}</div>
                {sec.items.map((item) => {
                  const selected = item === selectedItem
                  return (
                    <div
                      key={`${sec.title}:${item.id}`}
                      role="option"
                      aria-selected={selected}
                      aria-disabled={item.disabled}
                      data-selected={selected}
                      className={`palette-item ${selected ? 'selected' : ''} ${item.disabled ? 'disabled' : ''}`}
                      onMouseMove={() => {
                        const i = selectable.indexOf(item)
                        if (i >= 0 && i !== index) setIndex(i)
                      }}
                      onClick={() => execute(item)}
                    >
                      <span className="palette-icon">{item.icon}</span>
                      <span className="palette-label">{item.label}</span>
                      {item.meta && <span className="palette-meta">{item.meta}</span>}
                      {item.shortcut && <span className="kbd">{item.shortcut}</span>}
                    </div>
                  )
                })}
              </div>
            ))
          )}
        </div>
        <div className="palette-foot">
          <span>↑↓ navegar</span>
          <span>enter executar</span>
          <span>@ projetos</span>
          <span># notas</span>
          <span>&gt; comandos</span>
        </div>
      </section>
    </div>
  )
}
