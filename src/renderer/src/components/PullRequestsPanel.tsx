import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PrComment, PrResult, PrReview, PrReviewThread, ProjectInfo, PullRequestDetail, PullRequestSummary } from '@shared/ipc'
import { relativeTime } from '../format'
import { DiffView } from './DiffView'
import { Markdown } from './Markdown'
import { pruneSelection } from '../prSelection'

/**
 * PRs abertos do projeto, só leitura (spec 1.2.0, Parte 2).
 * Lista à esquerda; à direita, o PR selecionado com abas Geral e Inline.
 * Itens marcados vão para o Claude pelo modal de prompt.
 */

export type PrSendItem = { kind: 'comment'; comment: PrComment } | { kind: 'review'; review: PrReview } | { kind: 'thread'; thread: PrReviewThread }

interface Props {
  project: ProjectInfo
  visible: boolean
  onSendToClaude: (pr: PullRequestDetail, items: PrSendItem[]) => void
  /** Número de PRs abertos depois de cada consulta (badge da barra lateral); null em erro (badge some). */
  onCount: (n: number | null) => void
  onBack: () => void
}

type PrError = Extract<PrResult<unknown>, { ok: false }>['error']

const REFRESH_MS = 5 * 60_000
/** Linhas finais do diffHunk mostradas (o GitHub manda do início do hunk até a linha comentada). */
const HUNK_TAIL = 8
const LRM = String.fromCharCode(0x200e)

const REVIEW_STATE: Record<string, string> = {
  APPROVED: 'aprovou',
  CHANGES_REQUESTED: 'pediu mudanças',
  COMMENTED: 'comentou',
  DISMISSED: 'descartada',
  PENDING: 'pendente'
}

const noLink = (): null => null
const noop = (): void => undefined

function hunkTail(hunk: string): string {
  const lines = hunk.replace(/\r\n/g, '\n').split('\n')
  if (lines.length <= HUNK_TAIL + 1) return hunk
  // Reescreve o cabeçalho para os números baterem com as linhas mostradas.
  const m = lines[0].match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
  const body = lines.slice(1)
  const skipped = body.slice(0, body.length - HUNK_TAIL)
  const tail = body.slice(-HUNK_TAIL)
  if (!m) return [lines[0], ...tail].join('\n')
  let oldNo = Number(m[1])
  let newNo = Number(m[2])
  for (const l of skipped) {
    if (l.startsWith('+')) newNo++
    else if (l.startsWith('-')) oldNo++
    else {
      oldNo++
      newNo++
    }
  }
  return [`@@ -${oldNo} +${newNo} @@ …`, ...tail].join('\n')
}

function errorText(e: PrError): string {
  switch (e.kind) {
    case 'no-remote':
      return 'PRs disponíveis só para repositórios do GitHub'
    case 'auth':
    case 'forbidden':
      return 'credencial sem acesso a este repositório'
    case 'rate-limit':
      return e.resetAt
        ? `limite de requisições do GitHub atingido · libera às ${new Date(e.resetAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
        : 'limite de requisições do GitHub atingido'
    case 'no-token':
      return 'Nenhuma credencial do GitHub encontrada'
    default:
      return e.message
  }
}

const openExternal = (url: string) => (e: React.MouseEvent) => {
  e.preventDefault()
  window.cockpit.shell.openExternal(url)
}

function Body({ text }: { text: string }): React.JSX.Element {
  return text.trim() ? <Markdown body={text} resolveLink={noLink} onOpenNote={noop} /> : <span className="muted">(sem texto)</span>
}

function TokenForm({ onSaved }: { onSaved: () => void }): React.JSX.Element {
  const [token, setToken] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  return (
    <form
      className="pr-token"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!token.trim()) return
        const ok = await window.cockpit.prs.setToken(token.trim())
        setToken('')
        if (ok) onSaved()
        else setMsg('Não foi possível guardar o token com segurança neste sistema.')
      }}
    >
      <span className="field-hint">
        Faça login no GitHub pelo git (Git Credential Manager) ou informe um token de acesso pessoal com leitura do repositório. O token fica cifrado no
        cockpit e nunca sai do processo principal.
      </span>
      <div className="pr-token-row">
        <input className="input" type="password" autoComplete="off" spellCheck={false} placeholder="ghp_…" value={token} onChange={(e) => setToken(e.target.value)} />
        <button className="btn btn-primary" type="submit" disabled={!token.trim()}>
          salvar token
        </button>
      </div>
      {msg && <span className="field-hint pr-error">{msg}</span>}
    </form>
  )
}

export function PullRequestsPanel({ project, visible, onSendToClaude, onCount, onBack }: Props): React.JSX.Element {
  const [list, setList] = useState<PullRequestSummary[] | null>(null)
  const [listError, setListError] = useState<PrError | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [detail, setDetail] = useState<PullRequestDetail | null>(null)
  const [detailError, setDetailError] = useState<PrError | null>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'geral' | 'inline'>('geral')
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [hasMore, setHasMore] = useState(false)
  const [openResolved, setOpenResolved] = useState<Set<string>>(new Set())
  const seq = useRef(0)
  const selectedRef = useRef(selected)
  selectedRef.current = selected

  const loadDetail = useCallback(
    async (n: number, mine: number) => {
      const r = await window.cockpit.prs.detail(project.id, n)
      if (mine !== seq.current || selectedRef.current !== n) return
      if (r.ok) {
        setDetail(r.data)
        setDetailError(null)
        // Itens que sumiram no GitHub não contam mais em "N selecionados".
        const ids = [...r.data.comments.map((c) => c.id), ...r.data.reviews.map((x) => x.id), ...r.data.threads.map((t) => t.id)]
        setChecked((prev) => pruneSelection(prev, ids))
      } else {
        setDetail(null)
        setDetailError(r.error)
      }
    },
    [project.id]
  )

  const refresh = useCallback(async () => {
    const mine = ++seq.current
    setLoading(true)
    try {
      const r = await window.cockpit.prs.list(project.id)
      if (mine !== seq.current) return
      if (!r.ok) {
        setList(null)
        setListError(r.error)
        onCount(null)
        return
      }
      const items = r.data.items
      setList(items)
      setHasMore(r.data.hasMore)
      setListError(null)
      onCount(items.length)
      const keep = selectedRef.current !== null && items.some((p) => p.number === selectedRef.current)
      const n = keep ? selectedRef.current : (items[0]?.number ?? null)
      if (n !== selectedRef.current) {
        setSelected(n)
        selectedRef.current = n
      }
      if (n !== null) await loadDetail(n, mine)
      else setDetail(null)
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [project.id, onCount, loadDetail])

  // Ao ficar visível: atualiza. Depois, a cada 5 min só com o painel visível e a janela em foco.
  useEffect(() => {
    if (!visible) return
    void refresh()
    const id = window.setInterval(() => {
      if (document.hasFocus()) void refresh()
    }, REFRESH_MS)
    return () => window.clearInterval(id)
  }, [visible, refresh])

  const select = (n: number): void => {
    if (n === selected) return
    setSelected(n)
    selectedRef.current = n
    setDetail(null)
    setDetailError(null)
    setChecked(new Set())
    setOpenResolved(new Set())
    const mine = ++seq.current
    setLoading(true)
    void loadDetail(n, mine).finally(() => {
      if (mine === seq.current) setLoading(false)
    })
  }

  // Geral: comentários + reviews com corpo, em ordem cronológica.
  const general = useMemo(() => {
    if (!detail) return []
    const items: (PrSendItem & { at: string; id: string })[] = [
      ...detail.comments.map((c) => ({ kind: 'comment' as const, comment: c, at: c.createdAt, id: c.id })),
      ...detail.reviews.filter((r) => r.body.trim() || r.state !== 'COMMENTED').map((r) => ({ kind: 'review' as const, review: r, at: r.createdAt, id: r.id }))
    ]
    return items.sort((a, b) => a.at.localeCompare(b.at))
  }, [detail])

  // Inline: threads agrupadas por arquivo.
  const byFile = useMemo(() => {
    const m = new Map<string, PrReviewThread[]>()
    for (const t of detail?.threads ?? []) {
      const arr = m.get(t.path) ?? []
      arr.push(t)
      m.set(t.path, arr)
    }
    for (const arr of m.values()) arr.sort((a, b) => (a.line ?? 0) - (b.line ?? 0))
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [detail])

  const toggle = (id: string): void =>
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const selectedItems = (): PrSendItem[] => {
    if (!detail) return []
    return [
      ...general.filter((g) => checked.has(g.id)).map(({ at: _at, id: _id, ...item }) => item as PrSendItem),
      ...detail.threads.filter((t) => checked.has(t.id)).map((thread) => ({ kind: 'thread' as const, thread }))
    ]
  }

  const send = (items: PrSendItem[]): void => {
    if (detail && items.length) onSendToClaude(detail, items)
  }

  const sendOne = (item: PrSendItem): React.JSX.Element => (
    <button className="link-btn" title="Enviar só este item ao Claude" onClick={() => send([item])}>
      enviar ao Claude
    </button>
  )

  const head = (
    <div className="review-head">
      <span className="review-crumb">
        {project.name} <span className="sep">›</span> <span className="here">PRs</span>
      </span>
      <div style={{ flex: 1 }} />
      <button className="link-btn" onClick={() => void refresh()} disabled={loading}>
        {loading ? 'atualizando…' : '⟳ atualizar'}
      </button>
      <button className="link-btn" onClick={onBack}>
        ← voltar ao projeto
      </button>
    </div>
  )

  if (listError) {
    return (
      <div className="review">
        {head}
        <div className="panel review-empty pr-empty">
          <span>{errorText(listError)}</span>
          {(listError.kind === 'no-token' || listError.kind === 'auth' || listError.kind === 'forbidden') && <TokenForm onSaved={() => void refresh()} />}
        </div>
      </div>
    )
  }

  const nChecked = checked.size

  return (
    <div className="review">
      {head}
      <div className="pr-grid">
        <aside className="panel review-files">
          <div className="panel-header">
            <span className="label">Abertos</span>
            <span className="panel-sub">{list?.length ?? '…'}</span>
          </div>
          <div className="file-list">
            {list === null ? (
              <div className="vault-empty center">carregando…</div>
            ) : list.length === 0 ? (
              <div className="vault-empty center">Nenhum PR aberto.</div>
            ) : (
              list.map((p) => (
                <button key={p.number} className={`pr-row ${p.number === selected ? 'selected' : ''}`} onClick={() => select(p.number)} title={p.title}>
                  <span className="pr-num">#{p.number}</span>
                  <span className="pr-title">
                    {p.isDraft && <span className="pr-draft">rascunho</span>}
                    {p.title}
                  </span>
                  {p.commentCount > 0 && <span className="pr-count">●{p.commentCount}</span>}
                </button>
              ))
            )}
            {list !== null && hasMore && <div className="pr-truncated">Há mais PRs abertos no GitHub do que os 50 mostrados.</div>}
          </div>
        </aside>

        <section className="panel pr-detail">
          {!detail ? (
            <div className="review-empty pr-empty">
              {detailError ? <span>{errorText(detailError)}</span> : <span className="muted">{selected === null ? '' : 'carregando…'}</span>}
            </div>
          ) : (
            <>
              <div className="pr-detail-head">
                <div className="pr-detail-title">
                  <span className="pr-num">#{detail.number}</span> {detail.title}
                </div>
                <div className="pr-detail-meta">
                  {detail.author} · {detail.headRef} → {detail.baseRef} · atualizado {relativeTime(Date.parse(detail.updatedAt)) || 'agora'}
                  <a href="#" className="md-link" onClick={openExternal(detail.url)}>
                    Abrir no GitHub
                  </a>
                </div>
                <div className="panel-tabs" role="tablist" aria-label="Comentários">
                  <button role="tab" aria-selected={tab === 'geral'} className={`panel-tab ${tab === 'geral' ? 'active' : ''}`} onClick={() => setTab('geral')}>
                    Geral <span className="tab-count">{general.length}</span>
                  </button>
                  <button role="tab" aria-selected={tab === 'inline'} className={`panel-tab ${tab === 'inline' ? 'active' : ''}`} onClick={() => setTab('inline')}>
                    Inline <span className="tab-count">{detail.threads.length}</span>
                  </button>
                </div>
              </div>

              <div className="pr-items">
                {detail.truncated && (
                  <div className="pr-truncated">
                    há mais no GitHub ·{' '}
                    <a href="#" className="md-link" onClick={openExternal(detail.url)}>
                      ver tudo
                    </a>
                  </div>
                )}
                {tab === 'geral' ? (
                  general.length === 0 ? (
                    <div className="vault-empty center">Nenhum comentário geral.</div>
                  ) : (
                    general.map((g) => {
                      const c = g.kind === 'comment' ? g.comment : g.kind === 'review' ? g.review : null
                      if (!c) return null
                      return (
                        <article key={g.id} className={`pr-item ${checked.has(g.id) ? 'checked' : ''}`}>
                          <div className="pr-item-head">
                            <input type="checkbox" checked={checked.has(g.id)} onChange={() => toggle(g.id)} aria-label={`Selecionar comentário de ${c.author}`} />
                            <span className="pr-author">{c.author}</span>
                            {g.kind === 'review' && <span className={`pr-tag review-${g.review.state.toLowerCase()}`}>{REVIEW_STATE[g.review.state] ?? g.review.state}</span>}
                            <span className="muted">{relativeTime(Date.parse(c.createdAt)) || 'agora'}</span>
                            <div style={{ flex: 1 }} />
                            {sendOne(g)}
                            <a href="#" className="md-link" onClick={openExternal(c.url)}>
                              GitHub
                            </a>
                          </div>
                          <div className="pr-body">
                            <Body text={c.body} />
                          </div>
                        </article>
                      )
                    })
                  )
                ) : byFile.length === 0 ? (
                  <div className="vault-empty center">Nenhum comentário inline.</div>
                ) : (
                  byFile.map(([path, threads]) => (
                    <div key={path} className="pr-file">
                      <div className="pr-file-path" title={path}>
                        {LRM + path + LRM}
                      </div>
                      {threads.map((t) => {
                        const collapsed = t.isResolved && !openResolved.has(t.id)
                        const item: PrSendItem = { kind: 'thread', thread: t }
                        return (
                          <article key={t.id} className={`pr-item ${checked.has(t.id) ? 'checked' : ''} ${collapsed ? 'collapsed' : ''}`}>
                            <div className="pr-item-head">
                              <input type="checkbox" checked={checked.has(t.id)} onChange={() => toggle(t.id)} aria-label={`Selecionar thread em ${path}:${t.line ?? '?'}`} />
                              <span className="pr-loc">
                                {path.split('/').pop()}:{t.line ?? '?'}
                              </span>
                              {t.isResolved && <span className="pr-tag resolved">resolvida</span>}
                              {t.isOutdated && <span className="pr-tag outdated">desatualizada</span>}
                              <span className="muted">
                                {t.comments.length} {t.comments.length === 1 ? 'comentário' : 'comentários'}
                              </span>
                              <div style={{ flex: 1 }} />
                              {t.isResolved && (
                                <button
                                  className="link-btn"
                                  onClick={() =>
                                    setOpenResolved((prev) => {
                                      const next = new Set(prev)
                                      if (next.has(t.id)) next.delete(t.id)
                                      else next.add(t.id)
                                      return next
                                    })
                                  }
                                >
                                  {collapsed ? 'expandir' : 'recolher'}
                                </button>
                              )}
                              {sendOne(item)}
                            </div>
                            {!collapsed && (
                              <>
                                {t.diffHunk && (
                                  <div className="pr-hunk">
                                    <DiffView text={hunkTail(t.diffHunk)} sideBySide={false} />
                                  </div>
                                )}
                                {t.comments.map((c, i) => (
                                  <div key={c.id} className={`pr-thread-comment ${i > 0 ? 'reply' : ''}`}>
                                    <div className="pr-item-head">
                                      {i > 0 && <span className="muted">↳</span>}
                                      <span className="pr-author">{c.author}</span>
                                      <span className="muted">{relativeTime(Date.parse(c.createdAt)) || 'agora'}</span>
                                      <div style={{ flex: 1 }} />
                                      <a href="#" className="md-link" onClick={openExternal(c.url)}>
                                        GitHub
                                      </a>
                                    </div>
                                    <div className="pr-body">
                                      <Body text={c.body} />
                                    </div>
                                  </div>
                                ))}
                              </>
                            )}
                          </article>
                        )
                      })}
                    </div>
                  ))
                )}
              </div>

              <div className="pr-foot">
                {nChecked > 0 && (
                  <button className="link-btn" onClick={() => setChecked(new Set())}>
                    limpar seleção
                  </button>
                )}
                <div style={{ flex: 1 }} />
                <button className="btn btn-primary" disabled={nChecked === 0} onClick={() => send(selectedItems())}>
                  Enviar ao Claude ({nChecked} {nChecked === 1 ? 'selecionado' : 'selecionados'})
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
