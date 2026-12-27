import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ProjectInfo, VaultChange } from '@shared/ipc'
import type { ActionResult, Finding, SecretStatus, SecurityView as Data } from '@shared/sdd'
import { VaultLinkBar } from './VaultLinkBar'

interface Props {
  project: ProjectInfo
  visible: boolean
  vaultChange: VaultChange | null
  slot: HTMLElement | null
  onFix: (f: Finding) => void
  onNote: (path: string) => void
  /** Situação mudou: atualiza os avisos da home e da barra lateral. */
  onChanged: () => void
}

type Filter = 'all' | 'feature' | 'history'

const SEVERITY = { critical: 'Crítico', secret: 'Segredo', high: 'Alto', medium: 'Médio', low: 'Baixo' }
const SECRET_STEPS = ['Revogar o token no serviço', 'Gerar um novo e guardar no .env', 'Marcar aqui como revogado']

function stateText(f: Finding): string {
  if (f.kind === 'history') return { pending: 'Pendente', revoked: 'Revogado', 'false-positive': 'Falso positivo' }[f.secretStatus ?? 'pending']
  if (f.resolved) return 'Resolvido'
  return f.severity === 'critical' ? 'Bloqueia PR' : f.severity === 'low' ? 'Aberto' : 'Vai para o PR'
}

export function SecurityView({ project, visible, vaultChange, slot, onFix, onNote, onChanged }: Props): React.JSX.Element {
  const [data, setData] = useState<Data | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [nonce, setNonce] = useState(0)
  const reload = useCallback(() => setNonce((n) => n + 1), [])

  useEffect(() => {
    if (!visible) return
    let alive = true
    void window.cockpit.security.get(project.id).then((d) => alive && setData(d))
    return () => {
      alive = false
    }
  }, [project.id, visible, vaultChange, nonce])

  useEffect(() => window.cockpit.security.onChanged(reload), [reload])

  const run = async (label: string, fn: () => Promise<ActionResult>): Promise<void> => {
    setBusy(label)
    setMessage(null)
    const r = await fn().catch(() => ({ ok: false, message: 'A operação falhou.' }))
    setMessage({ ok: r.ok, text: r.message })
    setBusy(null)
    reload()
    onChanged()
  }

  const all = data?.findings ?? []
  const count = (k: Filter): number => all.filter((f) => k === 'all' || f.kind === k).length
  const shown = all.filter((f) => filter === 'all' || f.kind === filter)
  const f = shown.find((x) => x.id === selected) ?? shown[0] ?? null
  const mark = (status: SecretStatus): void => {
    if (f) void run('mark', () => window.cockpit.security.mark(project.id, f.id, status))
  }
  const p = data?.protection

  return (
    <div className="sdd">
      <main className="sdd-main">
        <header className="sdd-title">
          <h1>Segurança</h1>
          <div className="sdd-actions">
            <button className="btn" disabled={!!busy} onClick={() => void run('test', () => window.cockpit.security.test(project.id))} title="Tenta commitar um .env e uma chave falsa num índice temporário">
              {busy === 'test' ? 'Testando…' : 'Testar proteção'}
            </button>
            <button className="btn" disabled={!!busy} onClick={() => void run('scan', () => window.cockpit.security.scan(project.id))} title="Procura segredos em todos os commits com o gitleaks">
              {busy === 'scan' ? 'Varrendo…' : 'Varrer histórico'}
            </button>
          </div>
        </header>

        {p && (
          <div className={`sdd-box ${p.state === 'active' ? 'ok' : p.state === 'inactive' ? 'crit' : 'muted'} sdd-approve`}>
            <span>{p.message}</span>
            {p.state === 'active' && <span className="mono">pre-commit · pre-push{p.tested ? ' · testados' : ''}</span>}
          </div>
        )}
        {message && message.text !== p?.message && (
          <p className={`sdd-box ${message.ok ? 'ok' : 'warn'}`} role="status">
            {message.text}
          </p>
        )}

        {data && (
          <>
            <div className="chips">
              {(['all', 'feature', 'history'] as const).map((k) => (
                <button key={k} className={`chip ${filter === k ? 'active' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                  {{ all: 'Todos', feature: 'Das features', history: 'Do histórico' }[k]} · {count(k)}
                </button>
              ))}
            </div>
            {shown.length === 0 ? (
              <div className="empty">
                <strong>Nenhum achado</strong>
                <span>Nada nos relatórios das features abertas nem na última varredura do histórico.</span>
              </div>
            ) : (
              <ul className="sec-list">
                {shown.map((x) => (
                  <li key={x.id}>
                    <button className={`sec-row ${x.id === f?.id ? 'active' : ''} ${x.resolved ? 'resolved' : ''}`} aria-current={x.id === f?.id} onClick={() => setSelected(x.id)}>
                      <span className={`sev ${x.severity}`}>{SEVERITY[x.severity]}</span>
                      <span className="text">
                        {x.title}
                        <small>
                          {x.file ? `${x.file}${x.line ? `:${x.line}` : ''}` : 'sem arquivo informado'}
                        </small>
                      </span>
                      <span className="origin">{x.origin}</span>
                      <span className="state">{stateText(x)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {data.notices.map((n) => (
              <p key={n} className="sdd-box muted">
                {n}
              </p>
            ))}
            <div className="sdd-foot">
              {data.vaultAvailable ? <VaultLinkBar projectId={project.id} link={data.link} onChanged={reload} /> : <span className="sdd-source">vault não configurado: sem achados das features</span>}
              <span className="sdd-source">valores nunca são exibidos</span>
            </div>
          </>
        )}
      </main>

      {slot &&
        f &&
        createPortal(
          <div className="panel sec-detail">
            <span className="label">Achado</span>
            <strong>{f.title}</strong>
            {f.file && (
              <span className="mono">
                {f.file}
                {f.line ? `:${f.line}` : ''}
              </span>
            )}
            {f.detail && <p>{f.detail}</p>}
            {f.kind === 'history' && (
              <>
                <span className="mono hint">valor oculto</span>
                <span className="label">O que fazer</span>
                <ol>
                  {SECRET_STEPS.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </>
            )}
            <div className="sdd-actions">
              {!f.resolved && (
                <button className="btn btn-primary" onClick={() => onFix(f)}>
                  Corrigir com Claude
                </button>
              )}
              {f.kind === 'history' && !f.resolved && (
                <>
                  <button className="btn" disabled={!!busy} onClick={() => mark('revoked')}>
                    Já revoguei
                  </button>
                  <button className="btn" disabled={!!busy} onClick={() => mark('false-positive')}>
                    Falso positivo
                  </button>
                </>
              )}
              {f.kind === 'history' && f.resolved && (
                <button className="btn" disabled={!!busy} onClick={() => mark('pending')}>
                  Voltar para pendente
                </button>
              )}
              {f.notePath && (
                <button className="btn" onClick={() => onNote(f.notePath!)}>
                  Abrir relatório
                </button>
              )}
            </div>
          </div>,
          slot
        )}
    </div>
  )
}
