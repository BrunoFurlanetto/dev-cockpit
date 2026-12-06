import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectInfo, VaultChange, VaultIndex, VaultNote, VaultProjectNote, VaultSearchHit } from '@shared/ipc'
import { relativeTime } from '../format'
import { ChevronIcon, SearchIcon, VaultIcon } from './Icons'
import { Markdown, makeLinkResolver } from './Markdown'

interface Props {
  project: ProjectInfo
  index: VaultIndex | null
  /** Última mudança no vault (para recarregar a nota aberta e a lista do projeto). */
  change: VaultChange | null
  visible: boolean
  collapsed: boolean
  style: React.CSSProperties
  onToggleCollapse: () => void
  onOpenSettings: () => void
  /** Pedido externo (paleta) para abrir uma nota. */
  openRequest?: { path: string; nonce: number }
  onImplement: (note: VaultNote) => void
}

interface TreeNode {
  name: string
  path: string
  folders: TreeNode[]
  notes: { path: string; title: string }[]
}

function buildTree(paths: { path: string; title: string }[]): TreeNode {
  const root: TreeNode = { name: '', path: '', folders: [], notes: [] }
  for (const n of paths) {
    const parts = n.path.split('/')
    let node = root
    for (let i = 0; i < parts.length - 1; i++) {
      const folderPath = parts.slice(0, i + 1).join('/')
      let next = node.folders.find((f) => f.path === folderPath)
      if (!next) {
        next = { name: parts[i], path: folderPath, folders: [], notes: [] }
        node.folders.push(next)
      }
      node = next
    }
    node.notes.push(n)
  }
  const sort = (t: TreeNode): void => {
    t.folders.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    t.notes.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'))
    t.folders.forEach(sort)
  }
  sort(root)
  return root
}

const STATUS_KEYS = ['status', 'estado']

export function VaultPanel(props: Props): React.JSX.Element {
  const { project, index, change, visible, collapsed, style, onToggleCollapse, onOpenSettings, openRequest, onImplement } = props
  const [reloadTick, setReloadTick] = useState(0)
  const [taskError, setTaskError] = useState(false)
  const [projectNotes, setProjectNotes] = useState<VaultProjectNote[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [history, setHistory] = useState<string[]>([])
  const [note, setNote] = useState<VaultNote | null>(null)
  const [missing, setMissing] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<VaultSearchHit[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const articleRef = useRef<HTMLElement>(null)

  const available = index !== null

  // Notas ligadas ao projeto (recarrega quando o vault muda).
  const changeKey = change ? `${change.summary.noteCount}:${change.paths.join('|')}` : ''
  useEffect(() => {
    if (!available) {
      setProjectNotes([])
      return
    }
    void window.cockpit.vault.projectNotes(project.id).then(setProjectNotes)
  }, [available, project.id, changeKey])

  // No topo, só os planejamentos ativos do projeto (status: em-planejamento).
  const planningNotes = useMemo(() => projectNotes.filter((n) => n.planning), [projectNotes])

  // Seleção inicial: primeiro planejamento ativo do projeto.
  useEffect(() => {
    if (selected === null && planningNotes.length > 0) setSelected(planningNotes[0].path)
  }, [planningNotes, selected])

  const openNote = useCallback(
    (path: string) => {
      if (path === selected) return
      if (selected) setHistory((h) => [...h, selected].slice(-50))
      setSelected(path)
      setQuery('')
    },
    [selected]
  )

  // Pedido externo (paleta).
  const lastNonce = useRef(0)
  useEffect(() => {
    if (!openRequest || openRequest.nonce === lastNonce.current) return
    lastNonce.current = openRequest.nonce
    openNote(openRequest.path)
  }, [openRequest, openNote])

  // Carrega a nota selecionada; recarrega se ela mudou no disco.
  const selectedChanged = !!selected && !!change?.paths.includes(selected)
  useEffect(() => {
    if (!selected) {
      setNote(null)
      return
    }
    let cancelled = false
    void window.cockpit.vault.note(selected).then((n) => {
      if (cancelled) return
      setNote(n)
      setMissing(n === null)
    })
    return () => {
      cancelled = true
    }
  }, [selected, selectedChanged, changeKey, reloadTick])

  // Ao trocar de nota: rola para o topo e expande as pastas até ela.
  useEffect(() => {
    articleRef.current?.scrollTo({ top: 0 })
    if (!selected) return
    const parts = selected.split('/')
    setExpanded((prev) => {
      const next = new Set(prev)
      for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join('/'))
      return next
    })
  }, [selected])

  // Busca (debounce).
  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setHits([])
      return
    }
    const t = setTimeout(() => void window.cockpit.vault.search(q).then(setHits), 150)
    return () => clearTimeout(t)
  }, [query, changeKey])

  const allPaths = useMemo(() => index?.notes.map((n) => n.path) ?? [], [index])
  const resolveLink = useMemo(() => makeLinkResolver(allPaths, selected), [allPaths, selected])
  const tree = useMemo(() => buildTree(index?.notes.map((n) => ({ path: n.path, title: n.title })) ?? []), [index])

  const goBack = (): void => {
    const prev = history[history.length - 1]
    if (!prev) return
    setHistory((h) => h.slice(0, -1))
    setSelected(prev)
  }

  const toggleFolder = (p: string): void =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(p)) next.delete(p)
      else next.add(p)
      return next
    })

  const renderTree = (node: TreeNode, depth: number): React.ReactNode => (
    <>
      {node.folders.map((f) => {
        const open = expanded.has(f.path)
        return (
          <div key={f.path}>
            <button className="tree-row folder" style={{ paddingLeft: 6 + depth * 12 }} onClick={() => toggleFolder(f.path)} aria-expanded={open}>
              <span className="tree-caret">{open ? '▾' : '▸'}</span>
              {f.name}
            </button>
            {open && renderTree(f, depth + 1)}
          </div>
        )
      })}
      {node.notes.map((n) => (
        <button
          key={n.path}
          className={`tree-row note ${n.path === selected ? 'selected' : ''}`}
          style={{ paddingLeft: 18 + depth * 12 }}
          onClick={() => openNote(n.path)}
          title={n.path}
        >
          {n.title}
        </button>
      ))}
    </>
  )

  const fm = note?.frontmatter ?? {}
  const meta = index?.notes.find((n) => n.path === note?.path)
  const status = STATUS_KEYS.map((k) => fm[k]).find((v) => typeof v === 'string') as string | undefined

  let body: React.JSX.Element
  if (!available) {
    body = (
      <div className="panel-placeholder">
        <VaultIcon size={22} />
        <span>Pasta do vault não configurada ou não encontrada.</span>
        <button className="btn" onClick={onOpenSettings}>
          configurar vault
        </button>
      </div>
    )
  } else {
    body = (
      <div className="vault-body">
        <nav className="vault-side" aria-label="Notas">
          {query.trim() ? (
            <>
              <div className="vault-section">Resultados</div>
              {hits.length === 0 ? (
                <div className="vault-empty">nada encontrado</div>
              ) : (
                hits.map((h) => (
                  <button key={h.path} className={`hit ${h.path === selected ? 'selected' : ''}`} onClick={() => openNote(h.path)} title={h.path}>
                    <span className="hit-title">{h.title}</span>
                    {h.snippet && <span className="hit-snippet">{h.snippet}</span>}
                  </button>
                ))
              )}
            </>
          ) : (
            <>
              <div className="vault-section">Em planejamento</div>
              {planningNotes.length === 0 ? (
                <div className="vault-empty">nenhum planejamento em andamento</div>
              ) : (
                planningNotes.map((n) => (
                  <button
                    key={n.path}
                    className={`tree-row note ${n.path === selected ? 'selected' : ''}`}
                    style={{ paddingLeft: 6 }}
                    onClick={() => openNote(n.path)}
                    title={`${n.path}${n.reason === 'frontmatter' ? ' · projeto: no frontmatter' : ' · menciona o projeto'}`}
                  >
                    {n.reason === 'frontmatter' && <span className="fm-dot" aria-hidden="true" />}
                    {n.title}
                  </button>
                ))
              )}
              <div className="vault-section">Arquivos</div>
              {renderTree(tree, 0)}
            </>
          )}
        </nav>
        <article className="vault-note" ref={articleRef}>
          {!selected ? (
            <div className="vault-empty center">Escolha uma nota.</div>
          ) : missing ? (
            <div className="vault-empty center">Nota não encontrada (pode ter sido movida ou apagada).</div>
          ) : !note ? null : (
            <>
              <div className="note-head">
                {history.length > 0 && (
                  <button className="icon-btn" aria-label="Voltar" title="Voltar" onClick={goBack}>
                    ←
                  </button>
                )}
                <h1 className="note-title">{note.title}</h1>
              </div>
              <div className="note-meta">
                {(meta?.tags ?? []).slice(0, 8).map((t) => (
                  <span key={t} className="chip-tag">
                    #{t}
                  </span>
                ))}
                {status && <span className="chip-status">{status}</span>}
                <span className="note-when">editada {relativeTime(note.mtime) || 'agora'}</span>
              </div>
              {taskError && (
                <div className="docker-error" role="alert">
                  Não foi possível alterar a tarefa (a nota mudou?). Recarreguei a nota.
                </div>
              )}
              <Markdown
                body={note.body}
                resolveLink={resolveLink}
                onOpenNote={openNote}
                onToggleTask={(line, checked) => {
                  void window.cockpit.vault.toggleTask(note.path, line, checked).then((ok) => {
                    setTaskError(!ok)
                    setReloadTick((t) => t + 1)
                  })
                }}
              />
              <button className="implement-btn" onClick={() => onImplement(note)}>
                Implementar com Claude
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            </>
          )}
        </article>
      </div>
    )
  }

  return (
    <section className={`panel side-panel vault-panel ${collapsed ? 'collapsed' : ''}`} style={style} data-visible={visible}>
      <div className="panel-header">
        <span className="label">Vault</span>
        <span className="panel-sub">{index?.name ?? 'Obsidian'}</span>
        <div style={{ flex: 1 }} />
        {available && !collapsed && (
          <>
            <label className="vault-search">
              <SearchIcon size={12} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
                placeholder="buscar nota"
                aria-label="Buscar nota"
                spellCheck={false}
              />
            </label>
            <button
              className="link-btn"
              disabled={!note}
              onClick={() => note && window.cockpit.vault.openInObsidian(note.path)}
              title="Abrir esta nota no Obsidian"
            >
              abrir no Obsidian ↗
            </button>
          </>
        )}
        <button className="icon-btn" aria-label={collapsed ? 'Expandir Vault' : 'Recolher Vault'} aria-expanded={!collapsed} onClick={onToggleCollapse}>
          <ChevronIcon up={collapsed} />
        </button>
      </div>
      {!collapsed && body}
    </section>
  )
}
