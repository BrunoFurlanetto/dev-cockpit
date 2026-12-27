import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectAlerts } from '@shared/sdd'
import type { DockerSummary, ProjectInfo, TimeMap, VaultSummary } from '@shared/ipc'
import { formatDuration, normalize, relativeTime } from '../format'
import { PinIcon, SearchIcon } from './Icons'

interface Props {
  projectsDir: string
  projects: ProjectInfo[] | null
  openIds: string[]
  pinned: string[]
  lastOpened: Record<string, number>
  week: TimeMap
  docker: DockerSummary | null
  vault: VaultSummary | null
  active: boolean
  alerts: Record<string, ProjectAlerts>
  onOpen: (p: ProjectInfo) => void
  /** Abre o projeto já na tela do aviso. */
  onOpenView: (p: ProjectInfo, view: 'features' | 'security' | 'project') => void
  onTogglePin: (p: ProjectInfo) => void
  onSettings: () => void
  onRefresh: () => void
  onClone: () => void
  onCreateRepo: () => void
  onNewProject: () => void
}

const RECENT_DAYS = 14
const WEEK_COLORS = ['var(--accent)', '#8B9CFF', '#F5B547']
const OTHERS_COLOR = '#4A5A6A'

type Filter = { type: 'all' } | { type: 'alerts' } | { type: 'git' } | { type: 'recent' } | { type: 'docker' } | { type: 'vault' } | { type: 'tag'; tag: string }

function WeekSummary({ week }: { week: TimeMap }): React.JSX.Element {
  const entries = Object.entries(week)
    .filter(([, s]) => s >= 60)
    .sort((a, b) => b[1] - a[1])
  const total = entries.reduce((acc, [, s]) => acc + s, 0)
  const top = entries.slice(0, 3)
  const others = entries.slice(3).reduce((acc, [, s]) => acc + s, 0)
  const segments = [
    ...top.map(([name, s], i) => ({ name, s, color: WEEK_COLORS[i] })),
    ...(others > 0 ? [{ name: 'outros', s: others, color: OTHERS_COLOR }] : [])
  ]

  return (
    <div className="week">
      <div className="week-total">
        <span className="label">Esta semana</span>
        <span className="week-hours">{formatDuration(total)}</span>
      </div>
      <div className="week-detail">
        {total === 0 ? (
          <span className="week-empty">
            O tempo conta enquanto a aba de um projeto está ativa e a janela em foco.
          </span>
        ) : (
          <>
            <div className="week-bar">
              {segments.map((seg) => (
                <div key={seg.name} style={{ width: `${(seg.s / total) * 100}%`, background: seg.color }} />
              ))}
            </div>
            <div className="week-legend">
              {segments.map((seg) => (
                <span key={seg.name}>
                  <span style={{ color: seg.color }}>■</span> {seg.name} {formatDuration(seg.s)}
                </span>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

interface CardProps {
  p: ProjectInfo
  isOpen: boolean
  isPinned: boolean
  lastOpened?: number
  weekSeconds?: number
  /** null = projeto sem Docker; true/false = algum container rodando. */
  dockerRunning: boolean | null
  vaultNotes: number
  alerts?: ProjectAlerts
  onOpen: () => void
  onOpenView: (view: 'features' | 'security' | 'project') => void
  onTogglePin: () => void
}

function AlertTags({ a, onOpenView }: { a: ProjectAlerts; onOpenView: CardProps['onOpenView'] }): React.JSX.Element {
  const tag = (view: 'features' | 'security' | 'project', tone: string, text: string): React.JSX.Element => (
    <button
      key={text}
      className={`tag alert-tag ${tone}`}
      onClick={(e) => {
        e.stopPropagation()
        onOpenView(view)
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {text}
    </button>
  )
  return (
    <>
      {a.critical > 0 && tag('security', 'crit', `${a.critical} ${a.critical === 1 ? 'crítico' : 'críticos'}`)}
      {a.secrets > 0 && tag('security', 'crit', `${a.secrets} ${a.secrets === 1 ? 'segredo' : 'segredos'} no histórico`)}
      {a.waiting > 0 && tag('features', 'warn', `${a.waiting} ${a.waiting === 1 ? 'spec' : 'specs'} para aprovar`)}
      {a.draft && tag('project', 'warn', 'entrevista em aberto')}
    </>
  )
}

function ProjectCard({ p, isOpen, isPinned, lastOpened, weekSeconds, dockerRunning, vaultNotes, alerts, onOpen, onOpenView, onTogglePin }: CardProps): React.JSX.Element {
  return (
    <div
      className="card"
      role="button"
      tabIndex={0}
      title={p.path}
      data-project={p.id}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
    >
      <div className="card-top">
        <span className="initials">{p.initials}</span>
        <div className="card-name">
          <strong>{p.name}</strong>
          <span>{p.description || 'sem descrição'}</span>
        </div>
        <span className="card-when" title={lastOpened ? 'último acesso' : undefined}>
          {relativeTime(lastOpened)}
        </span>
        <button
          className={`pin ${isPinned ? 'pinned' : ''}`}
          aria-label={isPinned ? `Desafixar ${p.name}` : `Fixar ${p.name}`}
          aria-pressed={isPinned}
          title={isPinned ? 'Desafixar' : 'Fixar no topo'}
          onClick={(e) => {
            e.stopPropagation()
            onTogglePin()
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <PinIcon filled={isPinned} />
        </button>
      </div>
      <div className="card-tags">
        {alerts && <AlertTags a={alerts} onOpenView={onOpenView} />}
        {p.tags.map((t) => (
          <span key={t} className="tag">
            {t}
          </span>
        ))}
      </div>
      <div className="card-foot">
        <span className="branch">⎇ {p.branch ?? 'sem git'}</span>
        <span className="week-cell" title="horas nesta semana">
          ◷ {weekSeconds && weekSeconds >= 60 ? formatDuration(weekSeconds) : '—'}
        </span>
        {dockerRunning !== null && (
          <span className="docker-cell" title={dockerRunning ? 'algum container rodando' : 'nenhum container rodando'}>
            <span className="status-dot" style={{ background: dockerRunning ? 'var(--ok)' : 'var(--faint)' }} />
            docker
          </span>
        )}
        {vaultNotes > 0 && (
          <span className="vault-cell" title={`${vaultNotes} ${vaultNotes === 1 ? 'nota ligada' : 'notas ligadas'} no vault`}>
            ◆ vault
          </span>
        )}
        <span className={`open ${isOpen ? 'open-tab' : ''}`}>{isOpen ? 'aberto →' : 'abrir →'}</span>
      </div>
    </div>
  )
}

export function Home(props: Props): React.JSX.Element {
  const { projectsDir, projects, openIds, pinned, lastOpened, week, docker, vault, active, alerts, onOpen, onOpenView, onTogglePin, onSettings, onRefresh, onClone, onCreateRepo, onNewProject } = props
  const vaultCount = (p: ProjectInfo): number => vault?.projects[p.id] ?? 0

  /** Projeto "tem Docker": arquivo compose ou containers conhecidos. */
  const dockerOf = (p: ProjectInfo): boolean | null => {
    const d = docker?.projects[p.id]
    if (d && d.total > 0) return d.running > 0
    return p.composeFile || d?.hasCompose ? false : null
  }
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>({ type: 'all' })
  const searchRef = useRef<HTMLInputElement>(null)


  const tags = useMemo(() => {
    const count = new Map<string, number>()
    for (const p of projects ?? []) for (const t of p.tags) count.set(t, (count.get(t) ?? 0) + 1)
    return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t)
  }, [projects])

  const recentCutoff = Date.now() - RECENT_DAYS * 24 * 3600_000

  const visible = useMemo(() => {
    const q = normalize(query.trim())
    let list = (projects ?? []).filter((p) => {
      if (filter.type === 'tag' && !p.tags.includes(filter.tag)) return false
      if (filter.type === 'recent' && !((lastOpened[p.id] ?? 0) >= recentCutoff)) return false
      if (filter.type === 'alerts' && !alerts[p.id]) return false
      if (filter.type === 'git' && p.branch === null) return false
      if (filter.type === 'docker' && dockerOf(p) === null) return false
      if (filter.type === 'vault' && vaultCount(p) === 0) return false
      if (!q) return true
      return normalize(`${p.name} ${p.description} ${p.tags.join(' ')}`).includes(q)
    })
    if (filter.type === 'recent') list = [...list].sort((a, b) => (lastOpened[b.id] ?? 0) - (lastOpened[a.id] ?? 0))
    return list
    // recentCutoff muda a cada render; o filtro só precisa recalcular quando os dados mudam.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, query, filter, lastOpened, docker, vault, alerts])

  const pinnedSet = new Set(pinned)
  // Fixados: na ordem em que foram fixados.
  const pinnedVisible = filter.type === 'recent' ? [] : pinned.map((id) => visible.find((p) => p.id === id)).filter((p): p is ProjectInfo => !!p)
  const rest = filter.type === 'recent' ? visible : visible.filter((p) => !pinnedSet.has(p.id))

  const total = projects?.length ?? 0
  const alertCount = (projects ?? []).filter((p) => alerts[p.id]).length
  const gitCount = (projects ?? []).filter((p) => p.branch !== null).length
  const recentCount = (projects ?? []).filter((p) => (lastOpened[p.id] ?? 0) >= recentCutoff).length

  const renderCards = (list: ProjectInfo[]): React.JSX.Element => (
    <div className="cards">
      {list.map((p) => (
        <ProjectCard
          key={p.id}
          p={p}
          isOpen={openIds.includes(p.id)}
          isPinned={pinnedSet.has(p.id)}
          lastOpened={lastOpened[p.id]}
          weekSeconds={week[p.id]}
          dockerRunning={dockerOf(p)}
          vaultNotes={vaultCount(p)}
          alerts={alerts[p.id]}
          onOpen={() => onOpen(p)}
          onOpenView={(view) => onOpenView(p, view)}
          onTogglePin={() => onTogglePin(p)}
        />
      ))}
    </div>
  )

  const isTag = (t: string): boolean => filter.type === 'tag' && filter.tag === t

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
                const first = pinnedVisible[0] ?? rest[0]
                if (e.key === 'Enter' && first) onOpen(first)
              }}
              placeholder="buscar projeto"
              aria-label="Buscar projeto"
              spellCheck={false}
            />
          </label>
          <button className="btn" onClick={onRefresh} title="Ler a pasta de projetos de novo">
            atualizar
          </button>
          <button className="btn" onClick={onClone} title="Clonar um repositório do GitHub para a pasta de projetos">
            + clonar
          </button>
          <button className="btn" onClick={onCreateRepo} title="Criar um repositório na sua conta do GitHub e clonar">
            + repositório
          </button>
          <button className="btn btn-primary" onClick={onNewProject} title="Criar a pasta e começar a entrevista do projeto com o Claude">
            + novo projeto
          </button>
        </div>

        {total > 0 && (
          <div className="chips">
            <button className={`chip ${filter.type === 'all' ? 'active' : ''}`} onClick={() => setFilter({ type: 'all' })}>
              Todos · {total}
            </button>
            {(alertCount > 0 || filter.type === 'alerts') && (
              <button
                className={`chip ${filter.type === 'alerts' ? 'active' : 'chip-warn'}`}
                onClick={() => setFilter(filter.type === 'alerts' ? { type: 'all' } : { type: 'alerts' })}
                title="Specs para aprovar, achados de segurança e entrevistas em aberto"
              >
                Esperando você · {alertCount}
              </button>
            )}
            {gitCount < total && (
              <button
                className={`chip ${filter.type === 'git' ? 'active' : ''}`}
                onClick={() => setFilter(filter.type === 'git' ? { type: 'all' } : { type: 'git' })}
                title="Esconde as pastas que não são repositório git"
              >
                Com git · {gitCount}
              </button>
            )}
            <button
              className={`chip ${filter.type === 'recent' ? 'active' : ''}`}
              onClick={() => setFilter(filter.type === 'recent' ? { type: 'all' } : { type: 'recent' })}
              title={`Abertos nos últimos ${RECENT_DAYS} dias`}
            >
              Recentes{recentCount ? ` · ${recentCount}` : ''}
            </button>
            <button
              className={`chip ${filter.type === 'docker' ? 'active' : ''}`}
              onClick={() => setFilter(filter.type === 'docker' ? { type: 'all' } : { type: 'docker' })}
              title="Projetos com docker-compose ou containers"
            >
              Com Docker
            </button>
            {vault?.available && (
              <button
                className={`chip ${filter.type === 'vault' ? 'active' : ''}`}
                onClick={() => setFilter(filter.type === 'vault' ? { type: 'all' } : { type: 'vault' })}
                title="Projetos com notas ligadas no vault"
              >
                Com nota no Vault
              </button>
            )}
            {tags.filter((t) => t !== 'Docker').map((t) => (
              <button
                key={t}
                className={`chip ${isTag(t) ? 'active' : ''}`}
                onClick={() => setFilter(isTag(t) ? { type: 'all' } : { type: 'tag', tag: t })}
              >
                {t}
              </button>
            ))}
          </div>
        )}

        {total > 0 && <WeekSummary week={week} />}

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
            {pinnedVisible.length > 0 && (
              <>
                <div className="section-head">
                  <span className="label">Fixados</span>
                  <span className="hint">projetos atuais · sempre no topo da home</span>
                  <div className="rule" />
                </div>
                {renderCards(pinnedVisible)}
              </>
            )}
            <div className="section-head">
              <span className="label">{filter.type === 'recent' ? 'Recentes' : 'Todos'}</span>
              <span className="hint">
                {rest.length} {rest.length === 1 ? 'projeto' : 'projetos'}
              </span>
              <div className="rule" />
            </div>
            {rest.length === 0 ? (
              <div className="empty">
                <span>
                  {filter.type === 'recent' && !query
                    ? 'Nenhum projeto aberto recentemente.'
                    : pinnedVisible.length > 0 && !query
                      ? 'Todos os projetos deste filtro estão fixados.'
                      : 'Nenhum projeto corresponde à busca.'}
                </span>
              </div>
            ) : (
              renderCards(rest)
            )}
          </>
        )}
      </main>
    </div>
  )
}
