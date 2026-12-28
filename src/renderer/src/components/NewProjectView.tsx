import { useEffect, useState } from 'react'
import type { ProjectInfo, VaultChange } from '@shared/ipc'
import type { ProjectDraft, SetupItem } from '@shared/sdd'
import { openPhase, phaseItems, PROJECT_HINTS, type Zone } from '@shared/board'
import { InterviewBoard, type BoardProps } from './InterviewBoard'

interface Props extends BoardProps {
  project: ProjectInfo
  visible: boolean
  vaultChange: VaultChange | null
  /** `draft` = há rascunho no vault de onde seguir. */
  onResume: (draft: boolean) => void
  onSave: () => void
  /** Planeja a primeira feature da lista gravada na nota do projeto. */
  onPlanFirst: () => void
  onNote: (path: string) => void
}

const LABELS = ['Por quê', 'O quê', 'Regras', 'Como', 'Visual', 'Fechamento']
/** Os arquivos do repositório não avisam quando mudam: a tela confere enquanto está aberta. */
const SETUP_POLL_MS = 5_000

/** Quadro da entrevista: as respostas dadas nele e o rascunho que a skill grava no vault. */
export function NewProjectView({ project, visible, vaultChange, onResume, onSave, onPlanFirst, onNote, ...board }: Props): React.JSX.Element {
  const [draft, setDraft] = useState<ProjectDraft | null>(null)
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
  const log = board.chat?.state?.answers ?? []
  const current = openPhase(draft?.current ?? 0, log, LABELS.length)
  const zones: Zone[] = LABELS.map((label, i) => {
    const p = draft?.phases[i]
    const recorded = (p?.answers ?? []).map((a) => ({ label: a.q, text: a.a }))
    const given = phaseItems(log, i)
    // Fase gravada no vault vale mais que o que ficou na memória do quadro.
    const items = p?.state === 'approved' && recorded.length ? recorded : given.length ? [...recorded.filter((r) => !given.some((g) => g.label === r.label)), ...given] : recorded
    return { label, hint: PROJECT_HINTS[i], state: draft?.done || i < current ? 'approved' : i === current ? 'current' : 'next', items }
  })
  const ready = Boolean(draft?.done) && setup.length > 0 && setup.every((s) => s.done)
  const live = board.chat && !board.chat.exited

  return (
    <InterviewBoard
      {...board}
      title={project.name}
      subtitle="Novo projeto · suas respostas entram no quadro; cada fase aprovada é gravada no vault"
      zones={zones}
      current={current}
      actions={
        live &&
        !board.chat?.pending &&
        !draft?.done && (
          <button className="btn" onClick={onSave} title="Pede ao Claude para gravar o rascunho com o que você já respondeu">
            Salvar e continuar depois
          </button>
        )
      }
      finished={
        ready && (
          <>
            <p>
              <strong>Entrevista concluída.</strong> Você não precisa responder mais nada. O próximo passo é planejar a primeira feature.
            </p>
            <button type="button" className="btn btn-primary" onClick={onPlanFirst}>
              Planejar primeira feature
            </button>
          </>
        )
      }
      empty={
        <>
          <p>{draft?.done ? 'Entrevista concluída.' : draft ? 'A entrevista está parada. O Claude retoma da fase em aberto.' : 'Nenhuma entrevista em andamento.'}</p>
          {(!draft?.done || setup.some((s) => !s.done)) && (
            <button className="btn btn-primary" onClick={() => onResume(draft !== null)}>
              {draft?.done ? 'Concluir os passos finais' : draft ? 'Retomar entrevista' : 'Começar entrevista'}
            </button>
          )}
        </>
      }
      before={
        draft?.done && (
          <section className="sdd-box">
            <span className="label">Ao terminar</span>
            {setup.some((s) => !s.done) && <p className="muted">Quem faz estes passos é o Claude, na mesma conversa. Responda às perguntas até a lista fechar.</p>}
            {ready && <p className="muted">Tudo pronto.</p>}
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
        )
      }
    >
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
    </InterviewBoard>
  )
}
