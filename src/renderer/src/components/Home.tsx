import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectInfo } from '@shared/ipc'
import { SearchIcon } from './Icons'

interface Props {
  projectsDir: string
  projects: ProjectInfo[] | null
  openIds: string[]
  active: boolean
  onOpen: (p: ProjectInfo) => void
  onSettings: () => void
  onRefresh: () => void
}

function relativeTime(ms: number): string {
  if (!ms) return ''
  const diff = Date.now() - ms
  const min = 60_000
  const hour = 60 * min
  const day = 24 * hour
  if (diff < 5 * min) return 'agora'
  if (diff < hour) return `${Math.floor(diff / min)} min`
  if (diff < day) return `${Math.floor(diff / hour)} h`
  if (diff < 2 * day) return 'ontem'
  if (diff < 7 * day) return `${Math.floor(diff / day)} dias`
  if (diff < 30 * day) return `${Math.floor(diff / (7 * day))} sem`
  if (diff < 365 * day) {
    const months = Math.floor(diff / (30 * day))
    return months === 1 ? '1 mês' : `${months} meses`
  }
  const years = Math.floor(diff / (365 * day))
  return years === 1 ? '1 ano' : `${years} anos`
}

function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

export function Home({ projectsDir, projects, openIds, active, onOpen, onSettings, onRefresh }: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [tag, setTag] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  // Ctrl K foca a busca enquanto a home estiver visível (a paleta global vem na Etapa 4).
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])

  const tags = useMemo(() => {
    const count = new Map<string, number>()
    for (const p of projects ?? []) for (const t of p.tags) count.set(t, (count.get(t) ?? 0) + 1)
    return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t)
  }, [projects])

  const visible = useMemo(() => {
    const q = normalize(query.trim())
    return (projects ?? []).filter((p) => {
      if (tag && !p.tags.includes(tag)) return false
      if (!q) return true
      return normalize(`${p.name} ${p.description} ${p.tags.join(' ')}`).includes(q)
    })
  }, [projects, query, tag])

  const total = projects?.length ?? 0

  return (
    <div className="home">
      <main className="home-main">
        <div className="home-head">
          <div className="home-title">
            <span className="home-path" title={projectsDir}>
              {projectsDir}
            </span>
            <h1>Projetos</h1>
          </div>
          <label className="search">
            <SearchIcon />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setQuery('')
                if (e.key === 'Enter' && visible.length > 0) onOpen(visible[0])
              }}
              placeholder="buscar projeto"
              aria-label="Buscar projeto"
              spellCheck={false}
            />
            <span className="kbd">Ctrl K</span>
          </label>
          <button className="btn" onClick={onRefresh} title="Ler a pasta de projetos de novo">
            atualizar
          </button>
        </div>

        {total > 0 && (
          <div className="chips">
            <button className={`chip ${tag === null ? 'active' : ''}`} onClick={() => setTag(null)}>
              Todos · {total}
            </button>
            {tags.map((t) => (
              <button key={t} className={`chip ${tag === t ? 'active' : ''}`} onClick={() => setTag(tag === t ? null : t)}>
                {t}
              </button>
            ))}
          </div>
        )}

        {projects === null ? null : total === 0 ? (
          <div className="empty">
            <strong>Nenhum projeto encontrado</strong>
            <span>
              A pasta <code>{projectsDir}</code> não tem subpastas ou não pôde ser lida.
            </span>
            <button className="btn" onClick={onSettings}>
              trocar pasta de projetos
            </button>
          </div>
        ) : (
          <>
            <div className="section-head">
              <span className="label">Todos</span>
              <span className="hint">
                {visible.length} {visible.length === 1 ? 'projeto' : 'projetos'}
              </span>
              <div className="rule" />
            </div>
            {visible.length === 0 ? (
              <div className="empty">
                <span>Nenhum projeto corresponde à busca.</span>
              </div>
            ) : (
              <div className="cards">
                {visible.map((p) => {
                  const isOpen = openIds.includes(p.id)
                  return (
                    <button key={p.id} className="card" onClick={() => onOpen(p)} title={p.path}>
                      <div className="card-top">
                        <span className="initials">{p.initials}</span>
                        <div className="card-name">
                          <strong>{p.name}</strong>
                          <span>{p.description || 'sem descrição'}</span>
                        </div>
                        <span className="card-when">{relativeTime(p.modifiedAt)}</span>
                      </div>
                      <div className="card-tags">
                        {p.tags.map((t) => (
                          <span key={t} className="tag">
                            {t}
                          </span>
                        ))}
                      </div>
                      <div className="card-foot">
                        <span className="branch">⎇ {p.branch ?? 'sem git'}</span>
                        <span className={`open ${isOpen ? 'open-tab' : ''}`}>{isOpen ? 'aberto →' : 'abrir →'}</span>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  )
}
