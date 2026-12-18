const MAX_REPO_NAME = 100

/**
 * Nome de repositório novo, digitado pelo usuário → mensagem de erro, ou null
 * se válido. Mesma regra no diálogo e no main. Mais estrita que a do GitHub
 * (que troca caracteres inválidos por hífen): o nome criado é o nome digitado.
 */
export function validateRepoName(name: string): string | null {
  if (!name.trim()) return 'Informe o nome do repositório.'
  if (name.length > MAX_REPO_NAME) return `O nome pode ter no máximo ${MAX_REPO_NAME} caracteres.`
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return 'Use só letras, números, ponto, hífen e sublinhado.'
  // Pastas com ponto ficam escondidas na Home.
  if (name.startsWith('.')) return 'Nomes iniciados por ponto não aparecem no cockpit.'
  return null
}
