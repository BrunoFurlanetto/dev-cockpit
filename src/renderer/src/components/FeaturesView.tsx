import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ProjectInfo, VaultChange } from '@shared/ipc'
import type { CriterionResult, FeatureDetail, FeatureGroup, FeatureList } from '@shared/sdd'
import { VaultLinkBar } from './VaultLinkBar'

interface Props {
  project: ProjectInfo
  visible: boolean
  vaultChange: VaultChange | null
  /** Coluna da direita (junto do terminal) onde entram os links do vault. */
  slot: HTMLElement | null
  /** Grupo "Em andamento" escondido na lista (salvo no layout do projeto). */
  progressHidden: boolean
  onToggleProgress: () => void
  onPlan: () => void
  /** Volta ao quadro do planejamento em andamento, se houver. */
  onBoard?: () => void
  onAdjust: (spec: FeatureDetail, request: string) => void
  onImplement: (path: string) => void
  /** Depois do merge: o orquestrador atualiza o vault e arquiva a feature. */
  onClose: (path: string) => void
  onNote: (path: string) => void
  onOpenSettings: () => void
}

const GROUPS: { id: FeatureGroup; label: string }[] = [
  { id: 'waiting', label: 'Aguardando você' },
  { id: 'approved', label: 'Aprovada' },
  { id: 'progress', label: 'Em andamento' },
  { id: 'planning', label: 'Em planejamento' },
  { id: 'archived', label: 'Arquivadas' }
]
const RESULTS: Record<CriterionResult, string> = { passed: 'Passou', failed: 'Falhou', manual: 'Manual', missing: 'Sem teste', todo: 'A fazer', other: 'Outra etapa' }
const STEP_HINT = { done: 'concluída', current: 'etapa atual', waiting: 'esperando você', blocked: 'bloqueada', pending: 'a seguir', unknown: 'sem registro no vault' }

const stageTime = (at: string): string => new Date(at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

export function FeaturesView(props: Props): React.JSX.Element {
  const { project, visible, vaultChange, slot, progressHidden, onToggleProgress, onPlan, onBoard, onAdjust, onImplement, onClose, onNote, onOpenSettings } = props
  const [data, setData] = useState<FeatureList | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<FeatureDetail | null>(null)
  const [archived, setArchived] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const [request, setRequest] = useState('')
  const [closing, setClosing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [nonce, setNonce] = useState(0)
  const reload = useCallback(() => setNonce((n) => n + 1), [])

  useEffect(() => {
    if (!visible) return
    let alive = true
    void window.cockpit.sdd.features(project.id).then((d) => alive && setData(d))
    return () => {
      alive = false
    }
  }, [project.id, visible, vaultChange, nonce])

  // Sem escolha (ou com a spec escolhida removida): a primeira que espera por você; as escondidas, só se não houver outra.
  const list = data?.features ?? []
  const open = GROUPS.slice(0, 4).flatMap((g) => list.filter((f) => f.group === g.id))
  const current =
    list.find((f) => f.path === selected)?.path ?? (open.find((f) => !(progressHidden && f.group === 'progress')) ?? open[0])?.path ?? null

  useEffect(() => {
    if (!visible) return
    if (!current) {
      setDetail(null)
      return
    }
    let alive = true
    void window.cockpit.sdd.feature(project.id, current).then((d) => alive && setDetail(d))
    return () => {
      alive = false
    }
  }, [project.id, visible, current, data])

  useEffect(() => {
    setAdjusting(false)
    setRequest('')
    setMessage(null)
    setClosing(false)
  }, [current])

  const approve = async (d: FeatureDetail): Promise<void> => {
    setBusy(true)
    const r = await window.cockpit.sdd.approve(project.id, d.path, d.hash).catch(() => ({ ok: false, message: 'Não foi possível aprovar.' }))
    setMessage({ ok: r.ok, text: r.message })
    setBusy(false)
    reload()
  }

  const d = detail && detail.path === current ? detail : null
  const archivedCount = list.filter((f) => f.group === 'archived').length

  return (
    <div className="sdd">
      <aside className="sdd-list" aria-label="Features">
        <div className="sdd-list-head">
          <span className="label">Features</span>
          {onBoard && (
            <button className="link-btn" onClick={onBoard}>
              abrir planejamento
            </button>
          )}
          <button className="link-btn" onClick={onPlan} title="Abre uma sessão com a Marina para planejar uma feature">
            + planejar
          </button>
        </div>
        {GROUPS.map((g) => {
          const items = list.filter((f) => f.group === g.id)
          if (!items.length || (g.id === 'archived' && !archived)) return null
          const hidden = g.id === 'progress' && progressHidden
          return (
            <div key={g.id} className={`sdd-group sdd-${g.id}`}>
              <div className="sdd-group-head">
                <span className="sdd-group-name">
                  {g.label}
                  {hidden && ` (${items.length})`}
                </span>
                {g.id === 'progress' && (
                  <button className="link-btn" aria-expanded={!hidden} aria-label={`${hidden ? 'Mostrar' : 'Esconder'} features em andamento`} onClick={onToggleProgress}>
                    {hidden ? 'mostrar' : 'esconder'}
                  </button>
                )}
              </div>
              {!hidden && items.map((f) => (
                <button key={f.path} className={`sdd-item ${f.path === current ? 'active' : ''}`} aria-current={f.path === current} onClick={() => setSelected(f.path)}>
                  <span className="sdd-slug">{f.slug}</span>
                  <span className={`sdd-sub ${f.critical && g.id !== 'archived' ? 'crit' : ''}`}>{f.sub}</span>
                </button>
              ))}
            </div>
          )
        })}
        {archivedCount > 0 && (
          <button className="link-btn sdd-archived-btn" onClick={() => setArchived((v) => !v)}>
            {archived ? 'esconder arquivadas' : `${archivedCount} ${archivedCount === 1 ? 'arquivada' : 'arquivadas'}`}
          </button>
        )}
      </aside>

      <main className="sdd-main">
        {!data ? null : !data.vaultAvailable ? (
          <div className="empty">
            <strong>Vault não configurado</strong>
            <span>As specs são lidas do vault do Obsidian.</span>
            <button className="btn" onClick={onOpenSettings}>
              escolher a pasta do vault
            </button>
          </div>
        ) : !data.link.folder ? (
          <div className="empty">
            <strong>Projeto sem pasta no vault</strong>
            <span>O CLAUDE.md não informa o caminho e nenhuma pasta tem o nome deste projeto.</span>
            <VaultLinkBar projectId={project.id} link={data.link} onChanged={reload} />
          </div>
        ) : !d ? (
          <>
            {!list.some((f) => f.group !== 'archived') && (
              <div className="empty">
                <strong>Nenhuma feature aberta</strong>
                <span>Planeje a próxima com a Marina; a spec aparece aqui para você aprovar.</span>
                <button className="btn" onClick={onPlan}>
                  planejar feature
                </button>
              </div>
            )}
            <VaultLinkBar projectId={project.id} link={data.link} onChanged={reload} />
          </>
        ) : (
          <>
            <header className="sdd-title">
              <div>
                <h1>{d.title}</h1>
                {d.goal && <p>{d.goal}</p>}
              </div>
              <span className={`sdd-chip sdd-${d.group}`}>{d.status || 'sem status'}</span>
            </header>

            {message && (
              <p className={message.ok ? 'sdd-box ok' : 'sdd-box warn'} role="status">
                {message.text}
              </p>
            )}
            {d.legacy && d.group !== 'archived' && (
              <p className="sdd-box muted">
                Formato antigo: sem critérios CA-NN nem registro de aprovação. Para aprovar por aqui, peça a readequação do planejamento.
              </p>
            )}
            {d.changedAfterApproval && <p className="sdd-box warn">A spec mudou depois de aprovada em {d.approvedAt}. Os agentes param até você aprovar de novo.</p>}
            {d.problems.length > 0 && d.group !== 'archived' && (
              <div className="sdd-box muted">
                Ainda não dá para aprovar:
                <ul>
                  {d.problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
            )}
            {(d.canApprove || (d.canImplement && !d.started)) && (
              <div className={`sdd-box ${d.canApprove ? 'warn' : 'ok'} sdd-approve`}>
                <span>
                  {d.canApprove
                    ? 'A spec está pronta. Nada é implementado antes da sua aprovação.'
                    : `Spec aprovada${d.approvedAt ? ` em ${d.approvedAt}` : ''}. Pode ir para implementação.`}
                </span>
                <button className="btn" onClick={() => setAdjusting((v) => !v)}>
                  Pedir ajuste
                </button>
                {d.canApprove ? (
                  <button className="btn btn-primary" disabled={busy} onClick={() => void approve(d)}>
                    Aprovar spec
                  </button>
                ) : (
                  <button className="btn btn-primary" onClick={() => onImplement(d.path)}>
                    Implementar com Claude
                  </button>
                )}
              </div>
            )}
            {d.canClose && (
              <div className="sdd-box warn sdd-approve">
                <span>
                  {closing
                    ? 'Encerramento pedido ao Claude. Acompanhe na conversa; no fim, a feature vai para Arquivadas.'
                    : 'Já fez o merge do PR? Falta encerrar: o orquestrador atualiza as notas do vault e arquiva a feature.'}
                </span>
                {!closing && (
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      setClosing(true)
                      onClose(d.path)
                    }}
                  >
                    Fiz o merge, encerrar
                  </button>
                )}
              </div>
            )}
            {adjusting && (
              <form
                className="sdd-adjust"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!request.trim()) return
                  onAdjust(d, request)
                  setAdjusting(false)
                  setRequest('')
                }}
              >
                <textarea className="input" rows={3} autoFocus aria-label="O que ajustar na spec" placeholder="O que ajustar na spec?" value={request} onChange={(e) => setRequest(e.target.value)} />
                <button className="btn btn-primary" disabled={!request.trim()}>
                  Enviar para a Marina
                </button>
              </form>
            )}

            <section>
              <div className="sdd-section">
                <span className="label">Etapas</span>
                {d.stageAt === null ? (
                  <span className="hint" title="Esta feature ainda não tem etapa.md, gravado pelo orquestrador">
                    deduzidas dos arquivos do vault
                  </span>
                ) : (
                  <span className="hint">gravada pelo orquestrador{d.stageAt && ` em ${stageTime(d.stageAt)}`}</span>
                )}
              </div>
              <ol className="sdd-steps">
                {d.steps.map((s) => (
                  <li key={s.label} className={s.state} title={STEP_HINT[s.state]}>
                    <span className="bar" />
                    <span className="name">{s.label}</span>
                    <span className="who">{s.state === 'unknown' ? 'sem registro' : s.state === 'waiting' ? 'esperando você' : s.state === 'blocked' && d.stageAt !== null ? 'bloqueada' : s.who}</span>
                  </li>
                ))}
              </ol>
            </section>

            <section>
              <div className="sdd-section">
                <span className="label">Critérios</span>
                <span className="hint">{d.cover}</span>
                {d.coverCommit && <span className="hint">commit {d.coverCommit.slice(0, 7)}</span>}
              </div>
              {d.criteria.length > 0 && (
                <ul className="sdd-criteria">
                  {d.criteria.map((c) => (
                    <li key={c.id}>
                      <span className="id">{c.id}</span>
                      <span className="text">
                        {c.text}
                        <small>{c.how}</small>
                      </span>
                      <span className={`res ${c.result}`}>{c.result === 'other' && c.stage ? `Etapa ${c.stage}` : RESULTS[c.result]}</span>
                    </li>
                  ))}
                </ul>
              )}
              {d.warnings.length > 0 && (
                <ul className="sdd-warnings">
                  {d.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
            </section>
            <VaultLinkBar projectId={project.id} link={data.link} onChanged={reload} />
          </>
        )}
      </main>

      {slot &&
        d &&
        createPortal(
          <div className="panel sdd-notes">
            <span className="label">Vault</span>
            {d.notes.map((n) => (
              <button key={n.path} className="link-btn" title={n.path} onClick={() => onNote(n.path)}>
                {n.label}
              </button>
            ))}
          </div>,
          slot
        )}
    </div>
  )
}
