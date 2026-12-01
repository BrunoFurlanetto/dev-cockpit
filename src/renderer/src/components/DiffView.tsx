import { useMemo } from 'react'

/** Uma linha de diff unificado já classificada. */
export interface DiffLine {
  type: 'hunk' | 'ctx' | 'add' | 'del' | 'meta'
  text: string
  oldNo?: number
  newNo?: number
}

export function parseUnifiedDiff(text: string): DiffLine[] {
  const out: DiffLine[] = []
  let oldNo = 0
  let newNo = 0
  let inHunk = false
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const h = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/)
    if (h) {
      oldNo = Number(h[1])
      newNo = Number(h[2])
      inHunk = true
      out.push({ type: 'hunk', text: raw })
      continue
    }
    if (!inHunk) continue // cabeçalho (diff --git, index, ---/+++)
    if (raw.startsWith('+')) out.push({ type: 'add', text: raw.slice(1), newNo: newNo++ })
    else if (raw.startsWith('-')) out.push({ type: 'del', text: raw.slice(1), oldNo: oldNo++ })
    else if (raw.startsWith('\\')) out.push({ type: 'meta', text: raw.slice(2) })
    else if (raw.startsWith(' ')) out.push({ type: 'ctx', text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ })
    else if (raw.startsWith('diff --git')) inHunk = false
  }
  return out
}

interface Row {
  left?: DiffLine
  right?: DiffLine
  hunk?: string
}

/** Pareia remoções e adições consecutivas para a visão lado a lado. */
function toRows(lines: DiffLine[]): Row[] {
  const rows: Row[] = []
  let dels: DiffLine[] = []
  let adds: DiffLine[] = []
  const flush = (): void => {
    const n = Math.max(dels.length, adds.length)
    for (let i = 0; i < n; i++) rows.push({ left: dels[i], right: adds[i] })
    dels = []
    adds = []
  }
  for (const l of lines) {
    if (l.type === 'del') {
      if (adds.length) flush()
      dels.push(l)
    } else if (l.type === 'add') adds.push(l)
    else {
      flush()
      if (l.type === 'hunk') rows.push({ hunk: l.text })
      else if (l.type === 'ctx') rows.push({ left: l, right: l })
    }
  }
  flush()
  return rows
}

export function DiffView({ text, sideBySide }: { text: string; sideBySide: boolean }): React.JSX.Element {
  const lines = useMemo(() => parseUnifiedDiff(text), [text])
  const rows = useMemo(() => (sideBySide ? toRows(lines) : []), [lines, sideBySide])

  if (lines.length === 0) return <div className="diff-empty">Sem diferenças de conteúdo (talvez só permissões ou renomeação).</div>

  if (!sideBySide) {
    return (
      <div className="diff unified" role="table" aria-label="Diff unificado">
        {lines.map((l, i) =>
          l.type === 'hunk' ? (
            <div key={i} className="diff-hunk">
              {l.text}
            </div>
          ) : (
            <div key={i} className={`diff-line ${l.type}`}>
              <span className="ln">{l.oldNo ?? ''}</span>
              <span className="ln">{l.newNo ?? ''}</span>
              <span className="mark">{l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}</span>
              <span className="code">{l.text || ' '}</span>
            </div>
          )
        )}
      </div>
    )
  }

  return (
    <div className="diff split" role="table" aria-label="Diff lado a lado">
      {rows.map((r, i) =>
        r.hunk ? (
          <div key={i} className="diff-hunk">
            {r.hunk}
          </div>
        ) : (
          <div key={i} className="diff-row">
            <div className={`diff-cell ${r.left ? (r.left.type === 'del' ? 'del' : 'ctx') : 'empty'}`}>
              <span className="ln">{r.left?.oldNo ?? ''}</span>
              <span className="code">{r.left ? r.left.text || ' ' : ''}</span>
            </div>
            <div className={`diff-cell ${r.right ? (r.right.type === 'add' ? 'add' : 'ctx') : 'empty'}`}>
              <span className="ln">{r.right?.newNo ?? ''}</span>
              <span className="code">{r.right ? r.right.text || ' ' : ''}</span>
            </div>
          </div>
        )
      )}
    </div>
  )
}
