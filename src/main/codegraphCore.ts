// Partes puras da integração com o CodeGraph (sem electron, testáveis).

/** Acrescenta `line` ao texto do .git/info/exclude; null se já estiver lá. Mantém o final de linha do arquivo. */
export function addExcludeLine(excludeText: string, line: string): string | null {
  const eol = excludeText.includes('\r\n') ? '\r\n' : '\n'
  const lines = excludeText.split(/\r?\n/).map((l) => l.trim())
  if (lines.includes(line)) return null
  const base = excludeText === '' || /\r?\n$/.test(excludeText) ? excludeText : excludeText + eol
  return `${base}${line}${eol}`
}

/** Configuração MCP injetada nas sessões: um servidor `codegraph` (stdio). */
export function mcpConfigJson(command: string, prefixArgs: string[] = []): string {
  return JSON.stringify({ mcpServers: { codegraph: { command, args: [...prefixArgs, 'serve', '--mcp'] } } }, null, 2)
}

/** Caminho entre aspas simples para a linha de comando do PowerShell. */
export function psQuote(path: string): string {
  return `'${path.replace(/'/g, "''")}'`
}
