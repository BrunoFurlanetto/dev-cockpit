import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DocsIndex, ProjectInfo, VaultChange, VaultIndex, VaultNote, VaultProjectNote, VaultSearchHit } from '@shared/ipc'
import { resolveRelativeMd } from '@shared/mdLinks'
import type { VaultMode } from '@shared/vaultMode'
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
  /** Origem das notas: vault do Obsidian ou .md da pasta do projeto. */
  mode: VaultMode
  onModeChange: (mode: VaultMode) => void
  onToggleCollapse: () => void
  onOpenSettings: () => void
  /** Pedido externo (paleta) para abrir uma nota. */
  openRequest?: { path: string; nonce: number }
  onImplement: (note: VaultNote, origin: 'vault' | 'project') => void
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


interface NoteSource {
  /** Muda quando a origem muda (outro projeto): zera seleção e histórico. */
  scope: string
  enabled: boolean
  /** Muda a cada alteração no disco (recarrega nota aberta e busca). */
  version: string
  changedPaths: string[]
  read: (path: string) => Promise<VaultNote | null>
  search: (query: string) => Promise<VaultSearchHit[]>
  /** Nota aberta automaticamente quando nada está selecionado. */
  initial: string | null
}

/** Navegação de notas de uma origem: seleção, histórico, nota carregada, busca e pastas abertas. */
function useNoteBrowser(src: NoteSource) {
  const { scope, enabled, version, changedPaths, read, search, initial } = src
  const [selected, setSelected] = useState<string | null>(null)
  const [history, setHistory] = useState<string[]>([])
  const [note, setNote] = useState<VaultNote | null>(null)
  const [missing, setMissing] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<VaultSearchHit[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [reloadTick, setReloadTick] = useState(0)

  // Outra origem (projeto): começa do zero.
  const lastScope = useRef(scope)
  useEffect(() => {
    if (lastScope.current === scope) return
    lastScope.current = scope
    setSelected(null)
    setHistory([])
    setNote(null)
    setMissing(false)
    setQuery('')
    setExpanded(new Set())
  }, [scope])

  useEffect(() => {
    if (enabled && selected === null && initial) setSelected(initial)
  }, [enabled, selected, initial])

  const openNote = useCallback(
    (path: string) => {
      if (path === selected) return
      if (selected) setHistory((h) => [...h, selected].slice(-50))
      setSelected(path)
      setQuery('')
    },
    [selected]
  )

  const goBack = (): void => {
    const prev = history[history.length - 1]
    if (!prev) return
    setHistory((h) => h.slice(0, -1))
    setSelected(prev)
  }

  // Carrega a nota selecionada; recarrega se ela mudou no disco.
  const selectedChanged = !!selected && changedPaths.includes(selected)
  useEffect(() => {
    if (!enabled || !selected) {
      setNote(null)
      return
    }
    let cancelled = false
    void read(selected).then((n) => {
      if (cancelled) return
      setNote(n)
      setMissing(n === null)
    })
    return () => {
      cancelled = true
    }
  }, [enabled, selected, selectedChanged, version, reloadTick, read])

  // Ao trocar de nota: expande as pastas até ela.
  useEffect(() => {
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
    if (!enabled || !q) {
      setHits([])
      return
    }
    const t = setTimeout(() => void search(q).then(setHits), 150)
    return () => clearTimeout(t)
  }, [enabled, query, version, search])

  const toggleFolder = (p: string): void =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(p)) next.delete(p)
      else next.add(p)
      return next
    })

  return {
    selected,
    history,
    note,
    missing,
    query,
    setQuery,
    hits,
    expanded,
    openNote,
    goBack,
    toggleFolder,
    reload: () => setReloadTick((t) => t + 1)
  }
}

export function VaultPanel(props: Props): React.JSX.Element {
  const { project, index, change, visible, collapsed, style, mode, onModeChange, onToggleCollapse, onOpenSettings, openRequest, onImplement } =
    props
  const [taskError, setTaskError] = useState(false)
  const [projectNotes, setProjectNotes] = useState<VaultProjectNote[]>([])
  const [docs, setDocsState] = useState<DocsIndex | null>(null)
  // Conta cada índice recebido: o main pode ter reaberto o projeto, então a nota aberta é relida.
  const [docsLoads, setDocsLoads] = useState(0)
  const setDocs = useCallback((d: DocsIndex | null) => {
    setDocsState(d)
    setDocsLoads((n) => n + 1)
  }, [])
  const [docsChange, setDocsChange] = useState<{ paths: string[]; n: number }>({ paths: [], n: 0 })
  const articleRef = useRef<HTMLElement>(null)

  const available = index !== null
  const isProject = mode === 'project'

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

  // Docs do projeto: o main mantém um projeto por vez, então reindexa ao ficar visível.
  useEffect(() => {
    if (!isProject || !visible) return
    let cancelled = false
    void window.cockpit.docs.index(project.id).then((d) => {
      if (!cancelled && (d === null || d.projectId === project.id)) setDocs(d)
    })
    return () => {
      cancelled = true
    }
  }, [isProject, visible, project.id, setDocs])

  useEffect(
    () =>
      window.cockpit.docs.onChanged((c) => {
        if (c.projectId !== project.id) return
        setDocsChange((prev) => ({ paths: c.paths, n: prev.n + 1 }))
        void window.cockpit.docs.index(project.id).then((d) => {
          if (d && d.projectId === project.id) setDocs(d)
        })
      }),
    [project.id, setDocs]
  )

  const readVault = useCallback((p: string) => window.cockpit.vault.note(p), [])
  const searchVault = useCallback((q: string) => window.cockpit.vault.search(q), [])
  const readDoc = useCallback((p: string) => window.cockpit.docs.note(project.id, p), [project.id])
  const searchDocs = useCallback((q: string) => window.cockpit.docs.search(project.id, q), [project.id])

  const docsPaths = useMemo(() => docs?.notes.map((n) => n.path) ?? [], [docs])
  const readme = useMemo(() => docsPaths.find((p) => p.toLowerCase() === 'readme.md') ?? null, [docsPaths])

  const vaultNav = useNoteBrowser({
    scope: 'vault',
    enabled: available,
    version: changeKey,
    changedPaths: change?.paths ?? [],
    read: readVault,
    search: searchVault,
    initial: planningNotes[0]?.path ?? null
  })
  const docsNav = useNoteBrowser({
    scope: `docs:${project.id}`,
    enabled: docs !== null,
    version: `${docsChange.n}:${docsLoads}`,
    changedPaths: docsChange.paths,
    read: readDoc,
    search: searchDocs,
    initial: readme
  })
  const nav = isProject ? docsNav : vaultNav
  const { selected, note } = nav

  // Pedido externo (paleta): nota do vault.
  const lastNonce = useRef(0)
  useEffect(() => {
    if (!openRequest || openRequest.nonce === lastNonce.current) return
    lastNonce.current = openRequest.nonce
    if (isProject) onModeChange('vault')
    vaultNav.openNote(openRequest.path)
  }, [openRequest, vaultNav, isProject, onModeChange])

  // Ao trocar de nota ou de modo: rola para o topo.
  useEffect(() => {
    articleRef.current?.scrollTo({ top: 0 })
  }, [selected, mode])

  const vaultPaths = useMemo(() => index?.notes.map((n) => n.path) ?? [], [index])
  const resolveLink = useMemo(() => {
    if (!isProject) return makeLinkResolver(vaultPaths, selected)
    const byName = makeLinkResolver(docsPaths, selected)
    return (t: string) => resolveRelativeMd(docsPaths, selected, t) ?? byName(t)
  }, [isProject, vaultPaths, docsPaths, selected])
  const vaultTree = useMemo(() => buildTree(index?.notes.map((n) => ({ path: n.path, title: n.title })) ?? []), [index])
  const docsTree = useMemo(() => buildTree(docs?.notes.map((n) => ({ path: n.path, title: n.title })) ?? []), [docs])

  const renderTree = (node: TreeNode, depth: number): React.ReactNode => (
    <>
      {node.folders.map((f) => {
        const open = nav.expanded.has(f.path)
        return (
          <div key={f.path}>
            <button className="tree-row folder" style={{ paddingLeft: 6 + depth * 12 }} onClick={() => nav.toggleFolder(f.path)} aria-expanded={open}>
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
          onClick={() => nav.openNote(n.path)}
          title={n.path}
        >
          {n.title}
        </button>
      ))}
    </>
  )

  const fm = note?.frontmatter ?? {}
  const meta = (isProject ? docs?.notes : index?.notes)?.find((n) => n.path === note?.path)
  const status = STATUS_KEYS.map((k) => fm[k]).find((v) => typeof v === 'string') as string | undefined
  const sourceReady = isProject ? docs !== null : available

  let body: React.JSX.Element
  if (!isProject && !available) {
    body = (
      <div className="panel-placeholder">
        <VaultIcon size={22} />
        <span>Pasta do vault não configurada ou não encontrada.</span>
        <button className="btn" onClick={onOpenSettings}>
          configurar vault
        </button>
      </div>
    )
  } else if (isProject && !docs) {
    body = <div className="panel-placeholder">Carregando os arquivos .md do projeto…</div>
  } else {
    body = (
      <div className="vault-body">
        <nav className="vault-side" aria-label={isProject ? 'Arquivos do projeto' : 'Notas'}>
          {nav.query.trim() ? (
            <>
              <div className="vault-section">Resultados</div>
              {nav.hits.length === 0 ? (
                <div className="vault-empty">nada encontrado</div>
              ) : (
                nav.hits.map((h) => (
                  <button key={h.path} className={`hit ${h.path === selected ? 'selected' : ''}`} onClick={() => nav.openNote(h.path)} title={h.path}>
                    <span className="hit-title">{h.title}</span>
                    {h.snippet && <span className="hit-snippet">{h.snippet}</span>}
                  </button>
                ))
              )}
            </>
          ) : isProject ? (
            <>
              <div className="vault-section">Arquivos .md</div>
              {docs!.notes.length === 0 ? <div className="vault-empty">nenhum arquivo .md no projeto</div> : renderTree(docsTree, 0)}
              {docs!.truncated && <div className="vault-empty">mostrando os primeiros 3000 arquivos</div>}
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
                    onClick={() => nav.openNote(n.path)}
                    title={`${n.path}${n.reason === 'frontmatter' ? ' · projeto: no frontmatter' : ' · menciona o projeto'}`}
                  >
                    {n.reason === 'frontmatter' && <span className="fm-dot" aria-hidden="true" />}
                    {n.title}
                  </button>
                ))
              )}
              <div className="vault-section">Arquivos</div>
              {renderTree(vaultTree, 0)}
            </>
          )}
        </nav>
        <article className="vault-note" ref={articleRef}>
          {!selected ? (
            <div className="vault-empty center">{isProject ? 'Escolha um arquivo.' : 'Escolha uma nota.'}</div>
          ) : nav.missing ? (
            <div className="vault-empty center">Nota não encontrada (pode ter sido movida ou apagada).</div>
          ) : !note ? null : (
            <>
              <div className="note-head">
                {nav.history.length > 0 && (
                  <button className="icon-btn" aria-label="Voltar" title="Voltar" onClick={nav.goBack}>
                    ←
                  </button>
                )}
                <h1 className="note-title">{note.title}</h1>
              </div>
              <div className="note-meta">
                {isProject && <span className="note-when">{note.path}</span>}
                {(meta?.tags ?? []).slice(0, 8).map((t) => (
                  <span key={t} className="chip-tag">
                    #{t}
                  </span>
                ))}
                {status && <span className="chip-status">{status}</span>}
                <span className="note-when">editada {relativeTime(note.mtime) || 'agora'}</span>
              </div>
              {taskError && !isProject && (
                <div className="docker-error" role="alert">
                  Não foi possível alterar a tarefa (a nota mudou?). Recarreguei a nota.
                </div>
              )}
              <Markdown
                body={note.body}
                resolveLink={resolveLink}
                onOpenNote={nav.openNote}
                onToggleTask={
                  isProject
                    ? undefined
                    : (line, checked) => {
                        void window.cockpit.vault.toggleTask(note.path, line, checked).then((ok) => {
                          setTaskError(!ok)
                          vaultNav.reload()
                        })
                      }
                }
              />
              <button className="implement-btn" onClick={() => onImplement(note, mode)}>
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
        <div className="panel-tabs" role="tablist" aria-label="Origem das notas">
          {(['vault', 'project'] as const).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} className={`panel-tab ${mode === m ? 'active' : ''}`} onClick={() => onModeChange(m)}>
              {m === 'vault' ? 'Vault' : 'Projeto'}
            </button>
          ))}
        </div>
        <span className="panel-sub">{isProject ? project.name : (index?.name ?? 'Obsidian')}</span>
        <div style={{ flex: 1 }} />
        {sourceReady && !collapsed && (
          <>
            <label className="vault-search">
              <SearchIcon size={12} />
              <input
                value={nav.query}
                onChange={(e) => nav.setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && nav.setQuery('')}
                placeholder={isProject ? 'buscar arquivo' : 'buscar nota'}
                aria-label={isProject ? 'Buscar arquivo do projeto' : 'Buscar nota'}
                spellCheck={false}
              />
            </label>
            {!isProject && (
              <button
                className="link-btn"
                disabled={!note}
                onClick={() => note && window.cockpit.vault.openInObsidian(note.path)}
                title="Abrir esta nota no Obsidian"
              >
                abrir no Obsidian ↗
              </button>
            )}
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
