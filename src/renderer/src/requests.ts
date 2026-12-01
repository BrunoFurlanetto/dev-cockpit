import type { CommandId } from '@shared/ipc'

/** Pedido da paleta (ou de outro lugar do App) para um ProjectView executar algo. */
export type ProjectRequest =
  | { nonce: number; type: 'command'; commandId: CommandId }
  | { nonce: number; type: 'claude' }
  | { nonce: number; type: 'shell' }
  | { nonce: number; type: 'togglePanels' }
  | { nonce: number; type: 'note'; path: string }

/** Pedido sem o nonce (distribui o Omit sobre cada variante da união). */
export type ProjectRequestBody = ProjectRequest extends infer R ? (R extends unknown ? Omit<R, 'nonce'> : never) : never
