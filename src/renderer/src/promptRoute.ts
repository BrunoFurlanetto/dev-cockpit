/**
 * Destino de um prompt enviado a uma aba do Claude:
 * 'paste' = colar no terminal; 'queue' = guardar em pendingPrompt até o pty nascer
 * (aba aguardando o Obsidian); 'new' = abrir uma sessão nova.
 */
export function promptRoute(s: { exited: boolean; pending: boolean; ptyId?: string } | undefined): 'paste' | 'queue' | 'new' {
  if (!s || s.exited || s.pending) return 'new'
  return s.ptyId ? 'paste' : 'queue'
}
