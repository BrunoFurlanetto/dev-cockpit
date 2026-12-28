import { FEATURE_SECTIONS, openPhase, phaseItems, type Zone } from '@shared/board'
import type { ProjectInfo } from '@shared/ipc'
import { InterviewBoard, type BoardProps } from './InterviewBoard'

interface Props extends BoardProps {
  project: ProjectInfo
  onPlan: () => void
  onBack: () => void
}

/** Quadro do planejamento de uma feature. As respostas vivem só na conversa; a spec é gravada pela Marina no vault. */
export function PlanFeatureView({ project, onPlan, onBack, ...board }: Props): React.JSX.Element {
  const log = board.chat?.state?.answers ?? []
  const current = openPhase(0, log, FEATURE_SECTIONS.length)
  const approved = new Set(log.filter((e) => e.approved).map((e) => e.phase))
  const zones: Zone[] = FEATURE_SECTIONS.map((s, i) => ({
    ...s,
    state: approved.has(i) ? 'approved' : i === current ? 'current' : 'next',
    items: phaseItems(log, i)
  }))
  return (
    <InterviewBoard
      {...board}
      title="Planejar feature"
      subtitle={`${project.name} · aprovar uma seção aqui não aprova a spec; isso continua na tela Features`}
      zones={zones}
      current={current}
      actions={
        <button className="btn" onClick={onBack}>
          Ver Features
        </button>
      }
      empty={
        <>
          <p>Nenhum planejamento em andamento.</p>
          <button className="btn btn-primary" onClick={onPlan}>
            Planejar nova feature
          </button>
        </>
      }
    />
  )
}
