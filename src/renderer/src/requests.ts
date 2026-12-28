import type { CommandId } from '@shared/ipc'

/** Pedido da paleta (ou de outro lugar do App) para um ProjectView executar algo. */
export type ProjectRequest =
  | { nonce: number; type: 'command'; commandId: CommandId }
  | { nonce: number; type: 'claude' }
  | { nonce: number; type: 'shell' }
  | { nonce: number; type: 'togglePanels' }
  | { nonce: number; type: 'note'; path: string }
  /** target: 'new' ou o id da conversa do Claude. */
  /** agent: só com target 'new' — a sessão nova roda como esse agente (`--agent`). */
  | { nonce: number; type: 'prompt'; target: string; text: string; openReview?: boolean; agent?: string }
  | { nonce: number; type: 'openReview' }
  | { nonce: number; type: 'toggleReview' }
  | { nonce: number; type: 'focusSession'; sessionId: string }
  | { nonce: number; type: 'finalize' }
  /** Abre uma das telas do fluxo SDD. */
  | { nonce: number; type: 'view'; view: 'features' | 'security' | 'project' }
  /** Projeto recém-criado: abre a ficha e começa a entrevista. */
  | { nonce: number; type: 'newProject' }
  /** Abre um PowerShell e roda o comando (instalação do CodeGraph). */
  | { nonce: number; type: 'shellCommand'; text: string }

/** Pedido sem o nonce (distribui o Omit sobre cada variante da união). */
export type ProjectRequestBody = ProjectRequest extends infer R ? (R extends unknown ? Omit<R, 'nonce'> : never) : never
