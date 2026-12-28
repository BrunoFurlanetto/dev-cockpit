/**
 * Planejamento ativo: nota com `status: em-planejamento` no frontmatter,
 * fora de pastas de arquivo (archive, arquivados...).
 */

const ARCHIVE_SEGMENT = /^_?(archive|archived|arquivos?|arquivad[oa]s?)$/i

function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
}

export function isActivePlanning(status: unknown, path: string): boolean {
  if (typeof status !== 'string' || normalize(status) !== 'em-planejamento') return false
  return !path.split('/').some((seg) => ARCHIVE_SEGMENT.test(seg))
}
