/** Conversa mostrada ao lado de Features, Segurança e Projeto novo: a aba atual, se for do Claude; senão a última aberta. -1 = nenhuma. */
export function chatSessionKey(sessions: { key: number; kind: string; exited: boolean }[], current: number | null): number {
  const chats = sessions.filter((s) => s.kind === 'claude')
  const pick = chats.find((s) => s.key === current) ?? chats.filter((s) => !s.exited).at(-1) ?? chats.at(-1)
  return pick?.key ?? -1
}
