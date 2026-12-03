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

const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'])

interface KeyLike {
  key: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
}

/**
 * Tecla pressionada pelo usuário no terminal (o que cancela a finalização).
 * Só teclas contam: o onData do xterm também traz respostas automáticas do terminal
 * (DECRPM, protocolo de teclado, cores, mouse...) que não são digitação.
 * Atalhos globais nem chegam aqui (o App para a propagação na captura).
 */
export function isUserKeystroke(e: KeyLike, hasSelection: boolean): boolean {
  if (MODIFIERS.has(e.key)) return false
  const k = e.key.toLowerCase()
  // Copiar (Ctrl+C com seleção, Ctrl+Shift+C) não é digitar.
  if (e.ctrlKey && !e.altKey && k === 'c' && (e.shiftKey || hasSelection)) return false
  return true
}

/** Mesmo atraso do pasteAndSubmit: texto e Enter juntos o Claude Code trata como colagem e não envia. */
const SUBMIT_DELAY_MS = 250

export interface FinalizeExitDeps {
  write: (data: string) => void
  kill: () => void
  close: () => void
  schedule: (fn: () => void, ms: number) => void
}

/**
 * Encerra a sessão finalizada: `/exit`, Enter separado e, depois do prazo, mata o pty
 * e fecha a aba direto. Não espera o evento de saída: no Windows ele pode não chegar
 * depois de um kill, e o shell segue vivo (-NoExit) mesmo com o Claude encerrado.
 */
export function runFinalizeExit(d: FinalizeExitDeps): void {
  d.write('/exit')
  d.schedule(() => d.write('\r'), SUBMIT_DELAY_MS)
  d.schedule(() => {
    d.kill()
    d.close()
  }, FINALIZE_CLOSE_DELAY_MS)
}
