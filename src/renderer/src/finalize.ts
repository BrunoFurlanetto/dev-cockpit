// "Finalizar sessão": envia a mensagem de fechamento e, quando o Claude termina
// de registrar (hook Stop), fecha a aba. Esta é só a máquina de estados.

export type FinalizePhase = 'idle' | 'sent' | 'suspended' | 'closing' | 'done' | 'cancelled'

export type FinalizeEvent =
  | { type: 'stop' }
  | { type: 'approval' }
  | { type: 'notification' }
  | { type: 'userInput' }
  | { type: 'cancel' }
  | { type: 'exited' }
  | { type: 'timerElapsed' }

/** Espera do toast "Fechando sessão em 5 s" antes de encerrar. */
export const FINALIZE_CLOSE_DELAY_MS = 5000

export { DEFAULT_FINALIZE_MESSAGE } from '@shared/finalize'

const ACTIVE: ReadonlySet<FinalizePhase> = new Set(['sent', 'suspended', 'closing'])

export function finalizeReducer(phase: FinalizePhase, ev: FinalizeEvent): FinalizePhase {
  if (!ACTIVE.has(phase)) return phase
  switch (ev.type) {
    case 'exited':
      return 'done'
    case 'stop':
      return 'closing'
    case 'approval':
    case 'notification':
      return 'suspended'
    case 'userInput':
      // Responder a um pedido de aprovação não é desistir de finalizar.
      return phase === 'suspended' ? 'suspended' : 'cancelled'
    case 'cancel':
      return 'cancelled'
    case 'timerElapsed':
      return phase === 'closing' ? 'done' : phase
  }
}

/**
 * Dados do xterm que são respostas automáticas, não digitação: relatório de foco
 * (DECSET 1004: ESC[I / ESC[O), posição do cursor (ESC[r;cR) e atributos do terminal (ESC[?…c / ESC[>…c).
 * Não devem cancelar a finalização.
 */
// eslint-disable-next-line no-control-regex
const REPORT = /^(?:\x1b\[(?:I|O|\d+;\d+R|[?>][\d;]*c))+$/

export function isTerminalReport(data: string): boolean {
  return REPORT.test(data)
}
