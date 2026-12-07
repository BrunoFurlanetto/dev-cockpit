import { decodeLinkTarget } from '@shared/mdLinks'
import { Fragment, useMemo } from 'react'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkFrontmatter from 'remark-frontmatter'
import type { Nodes, Root, RootContent, PhrasingContent, TableRow } from 'mdast'

/**
 * Renderiza Markdown do Obsidian como elementos React (sem innerHTML):
 * HTML embutido aparece como texto e nunca é executado.
 * Suporta wikilinks ([[nota]], [[nota|alias]], [[nota#seção]]), tags e checklists.
 */

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkFrontmatter, ['yaml'])

interface Props {
  body: string
  /** Resolve o alvo de um wikilink para o caminho da nota (ou null se não existir). */
  resolveLink: (target: string) => string | null
  onOpenNote: (path: string) => void
  /** Clique numa caixa de tarefa: linha (1-based, no corpo) e novo estado. */
  onToggleTask?: (line: number, checked: boolean) => void
}

// [[alvo#seção|alias]], ![[embed]] ou #tag
const INLINE = /(!?)\[\[([^\]|#\n]+)(#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]|(^|\s)#([\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/gu

function isExternal(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

export function Markdown({ body, resolveLink, onOpenNote, onToggleTask }: Props): React.JSX.Element {
  const tree = useMemo(() => processor.parse(body) as Root, [body])

  const renderText = (value: string, key: string): React.ReactNode[] => {
    const out: React.ReactNode[] = []
    let last = 0
    let i = 0
    for (const m of value.matchAll(INLINE)) {
      const idx = m.index ?? 0
      if (m[2] !== undefined) {
        if (idx > last) out.push(value.slice(last, idx))
        const embed = m[1] === '!'
        const target = m[2].trim()
        const label = (m[4] ?? target.split('/').pop() ?? target).trim()
        if (embed) {
          out.push(
            <span key={`${key}-e${i++}`} className="md-embed">
              [incorporado: {target}]
            </span>
          )
        } else {
          const path = resolveLink(target)
          out.push(
            path ? (
              <a
                key={`${key}-w${i++}`}
                href="#"
                className="md-wikilink"
                title={path}
                onClick={(e) => {
                  e.preventDefault()
                  onOpenNote(path)
                }}
              >
                {label}
              </a>
            ) : (
              <span key={`${key}-w${i++}`} className="md-wikilink missing" title="nota não encontrada">
                {label}
              </span>
            )
          )
        }
        last = idx + m[0].length
      } else if (m[6] !== undefined) {
        const lead = m[5] ?? ''
        const start = idx + lead.length
        if (start > last) out.push(value.slice(last, start))
        out.push(
          <span key={`${key}-t${i++}`} className="md-tag">
            #{m[6]}
          </span>
        )
        last = idx + m[0].length
      }
    }
    if (last < value.length) out.push(value.slice(last))
    return out
  }

  const renderChildren = (nodes: (RootContent | PhrasingContent)[], key: string): React.ReactNode =>
    nodes.map((n, i) => <Fragment key={`${key}.${i}`}>{render(n as Nodes, `${key}.${i}`)}</Fragment>)

  const render = (node: Nodes, key: string): React.ReactNode => {
    switch (node.type) {
      case 'root':
        return renderChildren(node.children, key)
      case 'yaml':
      case 'definition':
      case 'footnoteDefinition':
        return null
      case 'heading': {
        const Tag = `h${Math.min(node.depth + 1, 6)}` as 'h2'
        return <Tag className={`md-h md-h${node.depth}`}>{renderChildren(node.children, key)}</Tag>
      }
      case 'paragraph':
        return <p>{renderChildren(node.children, key)}</p>
      case 'text':
        return renderText(node.value, key)
      case 'emphasis':
        return <em>{renderChildren(node.children, key)}</em>
      case 'strong':
        return <strong>{renderChildren(node.children, key)}</strong>
      case 'delete':
        return <del>{renderChildren(node.children, key)}</del>
      case 'inlineCode':
        return <code className="md-code">{node.value}</code>
      case 'code':
        return (
          <pre className="md-pre">
            <code>{node.value}</code>
          </pre>
        )
      case 'html':
        // HTML embutido: mostrado como texto, nunca interpretado.
        return <span className="md-html">{node.value}</span>
      case 'blockquote':
        return <blockquote className="md-quote">{renderChildren(node.children, key)}</blockquote>
      case 'list': {
        const isTask = node.children.some((c) => typeof c.checked === 'boolean')
        const cls = isTask ? 'md-list md-tasks' : 'md-list'
        return node.ordered ? (
          <ol className={cls} start={node.start ?? undefined}>
            {renderChildren(node.children, key)}
          </ol>
        ) : (
          <ul className={cls}>{renderChildren(node.children, key)}</ul>
        )
      }
      case 'listItem': {
        if (typeof node.checked === 'boolean') {
          // Item de checklist: o conteúdo do primeiro parágrafo fica na mesma linha.
          const [first, ...rest] = node.children
          const line = node.position?.start.line
          const checked = node.checked
          return (
            <li className={`md-task ${checked ? 'done' : ''}`}>
              {onToggleTask && line ? (
                <button
                  className="md-check clickable"
                  role="checkbox"
                  aria-checked={checked}
                  aria-label={checked ? 'Desmarcar tarefa' : 'Marcar tarefa como concluída'}
                  onClick={() => onToggleTask(line, !checked)}
                >
                  {checked ? '☑' : '☐'}
                </button>
              ) : (
                <span className="md-check" aria-label={checked ? 'concluída' : 'pendente'}>
                  {checked ? '☑' : '☐'}
                </span>
              )}
              <span className="md-task-body">
                {first?.type === 'paragraph' ? renderChildren(first.children, `${key}.p`) : first ? render(first, `${key}.f`) : null}
                {rest.length > 0 && renderChildren(rest, `${key}.r`)}
              </span>
            </li>
          )
        }
        // Itens "tight": parágrafo único vira texto direto.
        if (node.children.length === 1 && node.children[0].type === 'paragraph') {
          return <li>{renderChildren(node.children[0].children, key)}</li>
        }
        return <li>{renderChildren(node.children, key)}</li>
      }
      case 'thematicBreak':
        return <hr className="md-hr" />
      case 'break':
        return <br />
      case 'link': {
        const url = node.url
        if (isExternal(url)) {
          return (
            <a
              href="#"
              className="md-link"
              title={url}
              onClick={(e) => {
                e.preventDefault()
                window.cockpit.shell.openExternal(url)
              }}
            >
              {renderChildren(node.children, key)}
            </a>
          )
        }
        // Link Markdown para outra nota do vault.
        const target = /\.md(#.*)?$/i.test(url) ? decodeLinkTarget(url) : null
        const path = target ? resolveLink(target) : null
        return path ? (
          <a
            href="#"
            className="md-wikilink"
            onClick={(e) => {
              e.preventDefault()
              onOpenNote(path)
            }}
          >
            {renderChildren(node.children, key)}
          </a>
        ) : (
          <span className="md-link-plain">{renderChildren(node.children, key)}</span>
        )
      }
      case 'linkReference':
        return <span>{renderChildren(node.children, key)}</span>
      case 'image':
      case 'imageReference':
        return <span className="md-embed">[imagem{node.alt ? `: ${node.alt}` : ''}]</span>
      case 'footnoteReference':
        return <sup className="md-embed">[{node.identifier}]</sup>
      case 'table': {
        const [head, ...rows] = node.children as TableRow[]
        const align = node.align ?? []
        return (
          <div className="md-table-wrap">
            <table className="md-table">
              {head && (
                <thead>
                  <tr>
                    {head.children.map((c, i) => (
                      <th key={i} style={{ textAlign: align[i] ?? undefined }}>
                        {renderChildren(c.children, `${key}.h${i}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody>
                {rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.children.map((c, i) => (
                      <td key={i} style={{ textAlign: align[i] ?? undefined }}>
                        {renderChildren(c.children, `${key}.${ri}.${i}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      }
      default:
        return 'children' in node ? renderChildren((node as { children: RootContent[] }).children, key) : null
    }
  }

  return <div className="md">{render(tree, 'm')}</div>
}

/** Resolve wikilinks como o Obsidian: caminho exato, sufixo de caminho ou nome da nota. */
export function makeLinkResolver(paths: string[], fromPath: string | null): (target: string) => string | null {
  const lower = paths.map((p) => p.toLowerCase())
  const fromDir = fromPath ? fromPath.slice(0, fromPath.lastIndexOf('/') + 1).toLowerCase() : ''
  return (target) => {
    const t = target.trim().replace(/\\/g, '/').replace(/^\//, '')
    if (!t) return null
    const withExt = (/\.md$/i.test(t) ? t : `${t}.md`).toLowerCase()
    const exact = lower.indexOf(withExt)
    if (exact >= 0) return paths[exact]
    const candidates: number[] = []
    lower.forEach((p, i) => {
      if (p.endsWith('/' + withExt)) candidates.push(i)
    })
    if (candidates.length === 0) return null
    // Preferência: mesma pasta da nota atual, depois o caminho mais curto.
    const sameDir = candidates.find((i) => lower[i] === fromDir + withExt)
    if (sameDir !== undefined) return paths[sameDir]
    candidates.sort((a, b) => paths[a].length - paths[b].length)
    return paths[candidates[0]]
  }
}
