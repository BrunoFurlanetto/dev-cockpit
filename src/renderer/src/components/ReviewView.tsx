import { useCallback, useEffect, useMemo, useState } from 'react'
import type { GitDiff, GitFileStatus, GitStatus, ProjectInfo, TestResult } from '@shared/ipc'
import { relativeTime } from '../format'
import { DiffView } from './DiffView'

/** Marca de direção esquerda→direita (para textos cortados com direction: rtl). */
const LRM = String.fromCharCode(0x200e)

interface Props {
  project: ProjectInfo
  status: GitStatus | null
  testResult: TestResult | null
  /** Sessão do Claude que recebe o "pedir ajuste" (rótulo). */
  adjustTarget: string
  onRefresh: () => Promise<void>
  onAdjust: (text: string) => void
  onBack: () => void
}

const STATUS_LABEL: Record<GitFileStatus, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  untracked: 'U',
  conflict: '!'
}
const STATUS_TITLE: Record<GitFileStatus, string> = {
  modified: 'modificado',
  added: 'adicionado',
  deleted: 'apagado',
  renamed: 'renomeado',
  untracked: 'novo (não rastreado)',
  conflict: 'em conflito'
}

const errMsg = (e: unknown): string =>
  e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e)

export function ReviewView({ project, status, testResult, adjustTarget, onRefresh, onAdjust, onBack }: Props): React.JSX.Element {
  const files = useMemo(() => status?.files ?? [], [status])
  const [selected, setSelected] = useState<string | null>(null)
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [diff, setDiff] = useState<GitDiff | null>(null)
  const [sideBySide, setSideBySide] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState<null | 'commit' | 'push' | 'suggest' | 'discard'>(null)
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)
  const [adjust, setAdjust] = useState('')
  const [adjustSent, setAdjustSent] = useState(false)

  const included = files.filter((f) => !excluded.has(f.path)).map((f) => f.path)

  // Seleção: mantém o arquivo se ainda existir; senão, o primeiro.
  useEffect(() => {
    if (selected && files.some((f) => f.path === selected)) return
    setSelected(files[0]?.path ?? null)
  }, [files, selected])

  // Diff do arquivo selecionado (recarrega quando o status muda).
  const fileKey = files.map((f) => `${f.path}:${f.additions}:${f.deletions}:${f.status}`).join('|')
  useEffect(() => {
    if (!selected) {
      setDiff(null)
      return
    }
    let cancelled = false
    void window.cockpit.git.diff(project.id, selected).then((d) => {
      if (!cancelled) setDiff(d)
    })
    return () => {
      cancelled = true
    }
  }, [project.id, selected, fileKey])

  const toggle = (path: string): void =>
    setExcluded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  const allIncluded = files.length > 0 && excluded.size === 0

  // Sempre o arquivo selecionado na lista (nunca o diff que ainda pode ser do anterior).
  const target = files.find((f) => f.path === selected) ?? null

  const discard = useCallback(async () => {
    if (!target) return
    const path = target.path
    const untracked = target.status === 'untracked' || target.status === 'added'
    const ok = window.confirm(
      untracked
        ? `Descartar ${path}? O arquivo novo vai para a Lixeira do Windows.`
        : `Descartar as alterações em ${path}? O arquivo volta ao estado do último commit (não dá para desfazer pelo cockpit).`
    )
    if (!ok) return
    setBusy('discard')
    try {
      const done = await window.cockpit.git.discard(project.id, path)
      setFeedback(done ? { ok: true, text: `${path} descartado.` } : { ok: false, text: 'Não foi possível descartar o arquivo.' })
      await onRefresh()
    } catch (e) {
      setFeedback({ ok: false, text: errMsg(e) })
    } finally {
      setBusy(null)
    }
  }, [target, project.id, onRefresh])

  const commit = async (push: boolean): Promise<void> => {
    setBusy(push ? 'push' : 'commit')
    setFeedback(null)
    try {
      const r = await window.cockpit.git.commit(project.id, included, message, push)
      if (r.committed) {
        setMessage('')
        setExcluded(new Set())
      }
      const first = r.output.split('\n').filter(Boolean)
      setFeedback({
        ok: r.ok,
        text: r.ok
          ? push
            ? 'Commit feito e enviado.'
            : `Commit feito: ${first[0] ?? ''}`
          : r.committed
            ? `Commit feito, mas o push falhou: ${first.slice(-2).join(' ')}`
            : first.slice(-3).join(' ') || 'O commit falhou.'
      })
      await onRefresh()
    } catch (e) {
      setFeedback({ ok: false, text: errMsg(e) })
    } finally {
      setBusy(null)
    }
  }

  const suggest = async (): Promise<void> => {
    setBusy('suggest')
    setFeedback(null)
    try {
      setMessage(await window.cockpit.git.suggest(project.id, included))
    } catch (e) {
      setFeedback({ ok: false, text: `Sugestão falhou: ${errMsg(e)}` })
    } finally {
      setBusy(null)
    }
  }

  const sendAdjust = (): void => {
    if (!adjust.trim()) return
    onAdjust(adjust.trim())
    setAdjust('')
    setAdjustSent(true)
    setTimeout(() => setAdjustSent(false), 4000)
  }

  const selectedFile = files.find((f) => f.path === selected)

  return (
    <div className="review">
      <div className="review-head">
        <span className="review-crumb">
          {project.name} <span className="sep">›</span> <span className="here">revisão</span>
        </span>
        <span className="review-branch">
          ⎇ {status?.branch ?? '—'}
          {status && (status.ahead > 0 || status.behind > 0) && (
            <span className="ahead">
              {status.ahead > 0 && ` ↑${status.ahead}`}
              {status.behind > 0 && ` ↓${status.behind}`}
            </span>
          )}
        </span>
        <div style={{ flex: 1 }} />
        <button className="link-btn" onClick={onBack}>
          ← voltar ao projeto
        </button>
      </div>

      {status && !status.isRepo ? (
        <div className="panel review-empty">
          <span>Esta pasta não é um repositório git.</span>
        </div>
      ) : (
        <div className="review-grid">
          <aside className="panel review-files">
            <div className="panel-header">
              <span className="label">Alterações</span>
              <span className="panel-sub">{files.length}</span>
              <div style={{ flex: 1 }} />
              {files.length > 0 && (
                <button className="link-btn" onClick={() => setExcluded(allIncluded ? new Set(files.map((f) => f.path)) : new Set())}>
                  {allIncluded ? 'desmarcar todos' : 'marcar todos'}
                </button>
              )}
            </div>
            <div className="file-list">
              {files.length === 0 ? (
                <div className="vault-empty center">Nenhuma alteração. Árvore de trabalho limpa.</div>
              ) : (
                files.map((f) => (
                  <div key={f.path} className={`file-row ${f.path === selected ? 'selected' : ''}`} data-file={f.path}>
                    <input type="checkbox" checked={!excluded.has(f.path)} onChange={() => toggle(f.path)} aria-label={`Incluir ${f.path} no commit`} />
                    <button className="file-name" onClick={() => setSelected(f.path)} title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
                      <span className={`st st-${f.status}`} title={STATUS_TITLE[f.status]}>
                        {STATUS_LABEL[f.status]}
                      </span>
                      {/* Marcas LTR: o corte pela esquerda (direction: rtl) não move a pontuação (".env"). */}
                      <span className="fpath">{LRM + f.path + LRM}</span>
                    </button>
                    <span className="counts">
                      {f.secret ? (
                        <span className="muted">oculto</span>
                      ) : f.binary ? (
                        <span className="muted">bin</span>
                      ) : (
                        <>
                          {f.additions ? <span className="add">+{f.additions}</span> : null}
                          {f.deletions ? <span className="del">-{f.deletions}</span> : null}
                        </>
                      )}
                    </span>
                  </div>
                ))
              )}
            </div>
            <div className="tests-box">
              <span className="label">Testes</span>
              {testResult ? (
                <span className={testResult.passed ? 'test-ok' : 'test-fail'} title={`${testResult.label} · código ${testResult.exitCode}`}>
                  ● {testResult.summary}
                  <span className="muted"> · {testResult.label}, {relativeTime(testResult.at) || 'agora'}</span>
                </span>
              ) : (
                <span className="muted">nenhum teste rodado nesta sessão</span>
              )}
            </div>
          </aside>

          <section className="panel review-diff">
            <div className="panel-header">
              <span className="diff-title" title={selectedFile?.path}>
                {selectedFile ? selectedFile.path : 'Nenhum arquivo'}
              </span>
              <div style={{ flex: 1 }} />
              {diff && !diff.secret && !diff.binary && (
                <button className="mini-btn" onClick={() => setSideBySide((v) => !v)} aria-pressed={sideBySide}>
                  {sideBySide ? 'Unificado' : 'Lado a lado'}
                </button>
              )}
              {target && (
                <button
                  className="mini-btn danger"
                  // Só habilita quando o diff exibido é do arquivo selecionado.
                  disabled={busy !== null || diff?.path !== target.path}
                  onClick={() => void discard()}
                  title={`Descartar ${target.path}`}
                >
                  Descartar arquivo
                </button>
              )}
            </div>
            <div className="diff-scroll">
              {!selectedFile ? null : !diff || diff.path !== selectedFile.path ? (
                <div className="diff-empty">carregando…</div>
              ) : diff.secret ? (
                <div className="diff-empty">Conteúdo oculto: arquivos sensíveis (.env, chaves) não são exibidos no cockpit.</div>
              ) : diff.binary ? (
                <div className="diff-empty">Arquivo binário.</div>
              ) : diff.tooLarge ? (
                <div className="diff-empty">Diff grande demais para exibir aqui.</div>
              ) : (
                <DiffView text={diff.text} sideBySide={sideBySide} />
              )}
            </div>
          </section>

          <aside className="panel review-side">
            <div className="side-block">
              <span className="label">Commit</span>
              <label className="field">
                <span className="field-hint">
                  Mensagem{' '}
                  <button className="link-btn" disabled={busy !== null || included.length === 0} onClick={() => void suggest()}>
                    {busy === 'suggest' ? 'pedindo ao Claude…' : 'sugerir com Claude'}
                  </button>
                </span>
                <textarea
                  className="input commit-msg"
                  rows={5}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="feat(escopo): mensagem imperativa curta"
                  spellCheck={false}
                />
              </label>
              <button className="btn btn-primary" disabled={busy !== null || included.length === 0 || !message.trim()} onClick={() => void commit(false)}>
                {busy === 'commit' ? 'commitando…' : `Commit (${included.length} ${included.length === 1 ? 'arquivo' : 'arquivos'})`}
              </button>
              <button className="btn" disabled={busy !== null || included.length === 0 || !message.trim()} onClick={() => void commit(true)}>
                {busy === 'push' ? 'enviando…' : 'Commit e push'}
              </button>
              {feedback && (
                <div className={feedback.ok ? 'feedback-ok' : 'docker-error'} role="status">
                  {feedback.text}
                </div>
              )}
            </div>
            <div className="side-block">
              <span className="label">Pedir ajuste</span>
              <label className="field">
                <span className="field-hint">Vai para a sessão {adjustTarget}</span>
                <textarea
                  className="input"
                  rows={4}
                  value={adjust}
                  onChange={(e) => setAdjust(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && e.ctrlKey) {
                      e.preventDefault()
                      sendAdjust()
                    }
                  }}
                  placeholder="ex.: renomeie a view para exportar_relatorio_pdf"
                />
              </label>
              <button className="btn" disabled={!adjust.trim()} onClick={sendAdjust}>
                Enviar ao Claude
              </button>
              {adjustSent && <div className="feedback-ok">Enviado para {adjustTarget}.</div>}
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
