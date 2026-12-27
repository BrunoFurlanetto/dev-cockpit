import { useEffect, useState } from 'react'
import type { ProjectInfo, VaultChange } from '@shared/ipc'
import type { ProjectDraft, SetupItem } from '@shared/sdd'

interface Props {
  project: ProjectInfo
  visible: boolean
  vaultChange: VaultChange | null
  onResume: () => void
  onSave: () => void
  onNote: (path: string) => void
}

const LABELS = ['Por quê', 'O quê', 'Regras', 'Como', 'Visual', 'Fechamento']
const STATE = { approved: 'Aprovada', current: 'Em andamento', next: 'A seguir' }
/** Os arquivos do repositório não avisam quando mudam: a tela confere enquanto está aberta. */
const SETUP_POLL_MS = 5_000

/** Ficha da entrevista, preenchida a partir do rascunho que a skill grava no vault. */
export function NewProjectView({ project, visible, vaultChange, onResume, onSave, onNote }: Props): React.JSX.Element {
  const [draft, setDraft] = useState<ProjectDraft | null>(null)
  const [phase, setPhase] = useState<number | null>(null)
  useEffect(() => {
    if (!visible) return
    let alive = true
    void window.cockpit.sdd.draft(project.id).then((d) => alive && setDraft(d))
    return () => {
      alive = false
    }
  }, [project.id, visible, vaultChange])
  const [setup, setSetup] = useState<SetupItem[]>([])
  useEffect(() => {
    if (!visible) return
    let alive = true
    let timer = 0
    const check = async (): Promise<void> => {
      const r = await window.cockpit.sdd.setup(project.id).catch(() => null)
      if (!alive) return
      if (r) setSetup(r)
      timer = window.setTimeout(() => void check(), SETUP_POLL_MS)
    }
    void check()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [project.id, visible, vaultChange])
  // Fase aprovada: a ficha acompanha, mesmo que você estivesse olhando outra.
  useEffect(() => setPhase(null), [draft?.current])

  const phases = draft?.phases ?? LABELS.map((label, i) => ({ label, state: i === 0 ? ('current' as const) : ('next' as const), answers: [] }))
  const index = phase ?? draft?.current ?? 0
  const shown = phases[index]

  return (
    <div className="sdd">
      <main className="sdd-main">
        <header className="sdd-title">
          <div>
            <h1>{project.name}</h1>
            <p>Novo projeto · a ficha avança quando você aprova uma fase e o Claude grava o rascunho no vault</p>
          </div>
          <div className="sdd-actions">
            {draft && !draft.done && (
              <button className="btn" onClick={onResume}>
                Retomar entrevista
              </button>
            )}
            {!draft?.done && (
              <button className="btn" onClick={onSave} title="Pede ao Claude para gravar o rascunho com o que você já respondeu">
                Salvar e continuar depois
              </button>
            )}
          </div>
        </header>

        <div className="np-phases" role="tablist" aria-label="Fases">
          {phases.map((p, i) => (
            <button key={p.label} role="tab" aria-selected={i === index} className={`${p.state} ${i === index ? 'active' : ''}`} onClick={() => setPhase(i)}>
              <strong>
                {i + 1}. {p.label}
              </strong>
              <span>{STATE[p.state]}</span>
            </button>
          ))}
        </div>

        {shown.answers.length > 0 ? (
          <dl className="np-answers">
            {shown.answers.map((a, i) => (
              <div key={i}>
                <dt>{a.q || '—'}</dt>
                <dd>{a.a}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="sdd-box muted">
            {draft ? 'Nada registrado nesta fase ainda.' : 'O rascunho ainda não existe no vault. Responda às perguntas no terminal; ao aprovar cada fase, as respostas aparecem aqui.'}
          </p>
        )}

        {draft && draft.confirm.length > 0 && (
          <div className="sdd-box warn">
            <span className="label">Confirmar</span>
            <ul>
              {draft.confirm.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </div>
        )}

        <section>
          <span className="label">Ao terminar</span>
          {draft?.done && setup.some((s) => !s.done) && <p className="muted">Quem faz estes passos é o Claude, na mesma conversa. Responda no terminal até a lista fechar.</p>}
          {setup.length > 0 && setup.every((s) => s.done) && <p className="muted">Tudo pronto. Próximo passo: planejar a primeira feature, na tela Features.</p>}
          <ul className="np-end">
            {setup.map((s) => (
              <li key={s.label} className={s.done ? 'done' : ''}>
                {s.label}
                <span className="sr-only">{s.done ? ' (pronto)' : ' (pendente)'}</span>
                {s.detail && <small>{s.detail}</small>}
              </li>
            ))}
          </ul>
        </section>

        <div className="sdd-foot">
          <span className="sdd-source">
            {draft ? (draft.done ? 'entrevista concluída' : `rascunho: fase ${draft.current + 1} de 6${draft.updated ? ` · ${draft.updated}` : ''}`) : 'sem rascunho salvo'}
          </span>
          {draft && (
            <button className="link-btn" onClick={() => onNote(draft.path)}>
              abrir rascunho
            </button>
          )}
        </div>
      </main>
    </div>
  )
}
