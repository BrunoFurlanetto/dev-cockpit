/**
 * Resolve um link Markdown relativo (`../a.md`, `sub/b.md#x`, `/README.md`)
 * a partir da nota atual, contra a lista de caminhos conhecidos.
 * `target` já vem decodificado (ver `decodeLinkTarget`).
 * Devolve o caminho como está em `paths` ou null.
 */
export function resolveRelativeMd(paths: string[], fromPath: string | null, target: string): string | null {
  if (!fromPath) return null
  const t = target.replace(/#.*$/, '').trim().replace(/\\/g, '/')
  if (!/\.md$/i.test(t)) return null
  const base = t.startsWith('/') ? [] : fromPath.split('/').slice(0, -1)
  const out = [...base]
  for (const seg of t.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (out.length === 0) return null
      out.pop()
    } else out.push(seg)
  }
  const want = out.join('/').toLowerCase()
  return paths.find((p) => p.toLowerCase() === want) ?? null
}

/** Alvo de um link Markdown sem a âncora e decodificado uma vez; null se o `%` for inválido. */
export function decodeLinkTarget(url: string): string | null {
  try {
    return decodeURIComponent(url.replace(/#.*$/, ''))
  } catch {
    return null
  }
}
