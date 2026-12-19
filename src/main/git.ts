import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { shell } from 'electron'
import type { GitCommitResult, GitDiff, GitFile, GitFileStatus, GitStatus } from '@shared/ipc'
import type { DailyCommit } from '@shared/dailySummary'

/**
 * Operações de git do projeto via CLI (sem shell). Caminhos recebidos do
 * renderer só são aceitos se estiverem na lista de alterações atual.
 */

const MAX_DIFF_BYTES = 1024 * 1024
const MAX_UNTRACKED_COUNT_BYTES = 1024 * 1024

interface RunResult {
  code: number
  stdout: string
  stderr: string
}

function run(cwd: string, args: string[], input?: string, timeoutMs = 30_000): Promise<RunResult> {
  return new Promise((resolvePromise) => {
    const child = spawn('git', ['-c', 'core.quotepath=false', '-c', 'color.ui=false', ...args], {
      cwd,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' }
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    let size = 0
    child.stdout.on('data', (c: Buffer) => {
      size += c.length
      if (size <= MAX_DIFF_BYTES * 5) out.push(c)
    })
    child.stderr.on('data', (c: Buffer) => err.push(c))
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.on('error', (e) => {
      clearTimeout(timer)
      resolvePromise({ code: -1, stdout: '', stderr: String(e) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolvePromise({ code: code ?? -1, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') })
    })
    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
  })
}

/** Arquivos cujo conteúdo nunca é exibido nem enviado ao Claude. */
export function isSecretPath(p: string): boolean {
  const name = basename(p).toLowerCase()
  return /^\.env(\..+)?$/.test(name) || /\.(pem|key|pfx|p12)$/.test(name) || /^id_(rsa|ed25519|ecdsa|dsa)$/.test(name)
}

function mapStatus(xy: string): GitFileStatus {
  if (xy === '??') return 'untracked'
  if (xy.includes('U') || xy === 'AA' || xy === 'DD') return 'conflict'
  if (xy.includes('R')) return 'renamed'
  if (xy.includes('D')) return 'deleted'
  if (xy[0] === 'A') return 'added'
  return 'modified'
}

async function hasHead(cwd: string): Promise<boolean> {
  return (await run(cwd, ['rev-parse', '--verify', '-q', 'HEAD'])).code === 0
}

async function countLines(abs: string): Promise<{ lines: number | null; binary: boolean }> {
  try {
    const stat = await fs.stat(abs)
    if (!stat.isFile() || stat.size > MAX_UNTRACKED_COUNT_BYTES) return { lines: null, binary: false }
    const buf = await fs.readFile(abs)
    if (buf.subarray(0, 8000).includes(0)) return { lines: null, binary: true }
    const text = buf.toString('utf8')
    if (!text) return { lines: 0, binary: false }
    return { lines: text.split('\n').length - (text.endsWith('\n') ? 1 : 0), binary: false }
  } catch {
    return { lines: null, binary: false }
  }
}

export async function gitStatus(cwd: string): Promise<GitStatus> {
  const empty: GitStatus = { isRepo: false, branch: null, upstream: null, ahead: 0, behind: 0, files: [] }
  const st = await run(cwd, ['status', '--porcelain=v1', '-z', '-uall', '--branch'])
  if (st.code !== 0) return empty

  const tokens = st.stdout.split('\0').filter((t) => t.length > 0)
  let branch: string | null = null
  let upstream: string | null = null
  let ahead = 0
  let behind = 0
  const files: GitFile[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.startsWith('## ')) {
      // Ex.: "main...origin/main [ahead 1, behind 2]", "No commits yet on main", "HEAD (no branch)"
      const head = t.slice(3).replace(/^(No commits yet on |Initial commit on )/, '')
      const bracket = head.indexOf(' [')
      const refs = bracket >= 0 ? head.slice(0, bracket) : head
      const info = bracket >= 0 ? head.slice(bracket + 2, -1) : ''
      const [local, remote] = refs.split('...')
      branch = local.startsWith('HEAD (no branch)') ? 'HEAD (destacado)' : local
      upstream = remote ?? null
      ahead = Number(info.match(/ahead (\d+)/)?.[1] ?? 0)
      behind = Number(info.match(/behind (\d+)/)?.[1] ?? 0)
      continue
    }
    const xy = t.slice(0, 2)
    const path = t.slice(3)
    const status = mapStatus(xy)
    const file: GitFile = { path, status, additions: null, deletions: null, secret: isSecretPath(path), binary: false }
    if (xy.includes('R') || xy.includes('C')) {
      file.oldPath = tokens[i + 1]
      i++
    }
    files.push(file)
  }

  // +/− por arquivo (rastreados) e contagem de linhas (novos).
  const head = await hasHead(cwd)
  const num = head ? await run(cwd, ['diff', 'HEAD', '--numstat', '-z', '-M']) : await run(cwd, ['diff', '--cached', '--numstat', '-z'])
  if (num.code === 0) {
    const parts = num.stdout.split('\0')
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]
      if (!p) continue
      const m = p.match(/^(\d+|-)\t(\d+|-)\t(.*)$/)
      if (!m) continue
      let path = m[3]
      if (!path) {
        // Renomeado: "a\td\t\0antigo\0novo"
        path = parts[i + 2] ?? ''
        i += 2
      }
      const f = files.find((x) => x.path === path)
      if (!f) continue
      if (m[1] === '-') f.binary = true
      else {
        f.additions = Number(m[1])
        f.deletions = Number(m[2])
      }
    }
  }
  await Promise.all(
    files
      .filter((f) => f.status === 'untracked' || (f.additions === null && !f.binary && f.status !== 'deleted'))
      .map(async (f) => {
        const c = await countLines(join(cwd, f.path))
        f.binary = c.binary
        if (c.lines !== null) {
          f.additions = c.lines
          f.deletions = 0
        }
      })
  )
  files.sort((a, b) => a.path.localeCompare(b.path))
  return { isRepo: true, branch, upstream, ahead, behind, files }
}

function insideRepo(cwd: string, rel: string): string | null {
  const root = resolve(cwd)
  const abs = resolve(root, rel)
  return abs === root || !abs.startsWith(root + sep) ? null : abs
}

async function findFile(cwd: string, path: string): Promise<GitFile | null> {
  const st = await gitStatus(cwd)
  return st.files.find((f) => f.path === path) ?? null
}

export async function gitDiff(cwd: string, path: string): Promise<GitDiff | null> {
  const f = await findFile(cwd, path)
  if (!f) return null
  const base: GitDiff = { path, status: f.status, secret: f.secret, binary: f.binary, tooLarge: false, text: '' }
  if (f.secret || f.binary) return base
  const abs = insideRepo(cwd, path)
  if (!abs) return null

  let text = ''
  if (f.status === 'untracked' || (f.status === 'added' && !(await hasHead(cwd)))) {
    try {
      const stat = await fs.stat(abs)
      if (stat.size > MAX_DIFF_BYTES) return { ...base, tooLarge: true }
      const content = (await fs.readFile(abs, 'utf8')).replace(/\r\n/g, '\n')
      const lines = content.length ? content.replace(/\n$/, '').split('\n') : []
      text = `@@ -0,0 +1,${lines.length} @@\n` + lines.map((l) => `+${l}`).join('\n')
    } catch {
      return null
    }
  } else {
    const paths = f.oldPath ? [f.oldPath, path] : [path]
    const r = await run(cwd, ['diff', 'HEAD', '--no-ext-diff', '-M', '--', ...paths])
    if (r.code !== 0) return null
    text = r.stdout
  }
  if (text.length > MAX_DIFF_BYTES) return { ...base, tooLarge: true }
  return { ...base, text }
}

export async function gitDiscard(cwd: string, path: string): Promise<boolean> {
  const f = await findFile(cwd, path)
  if (!f) return false
  const abs = insideRepo(cwd, path)
  if (!abs) return false
  if (f.status === 'untracked') {
    // Lixeira do Windows: recuperável.
    await shell.trashItem(abs)
    return true
  }
  if (f.status === 'added') {
    await run(cwd, ['restore', '--staged', '--', path])
    await shell.trashItem(abs)
    return true
  }
  const paths = f.oldPath ? [f.oldPath, path] : [path]
  const r = await run(cwd, ['restore', '--staged', '--worktree', '--source=HEAD', '--', ...paths])
  if (r.code !== 0 && f.oldPath) {
    // Renomeado: o caminho novo não existe no HEAD; tira do índice e manda para a Lixeira.
    await run(cwd, ['restore', '--staged', '--worktree', '--source=HEAD', '--', f.oldPath])
    await run(cwd, ['restore', '--staged', '--', path])
    await shell.trashItem(abs).catch(() => undefined)
    return true
  }
  return r.code === 0
}

export async function gitCommit(cwd: string, paths: string[], message: string, push: boolean): Promise<GitCommitResult> {
  const msg = String(message ?? '').trim()
  if (!msg) return { ok: false, committed: false, pushed: false, output: 'Escreva a mensagem do commit.' }
  const st = await gitStatus(cwd)
  const chosen = st.files.filter((f) => paths.includes(f.path))
  if (chosen.length === 0) return { ok: false, committed: false, pushed: false, output: 'Nenhum arquivo selecionado.' }
  if (chosen.some((f) => f.status === 'conflict')) {
    return { ok: false, committed: false, pushed: false, output: 'Há arquivos em conflito: resolva antes de commitar.' }
  }
  const pathspec = [...new Set(chosen.flatMap((f) => (f.oldPath ? [f.oldPath, f.path] : [f.path])))]
  const add = await run(cwd, ['add', '-A', '--', ...pathspec])
  if (add.code !== 0) return { ok: false, committed: false, pushed: false, output: add.stderr || add.stdout }
  const commit = await run(cwd, ['commit', '-F', '-', '--', ...pathspec], msg + '\n')
  if (commit.code !== 0) return { ok: false, committed: false, pushed: false, output: (commit.stderr || commit.stdout).trim() }
  let output = commit.stdout.trim()
  if (!push) return { ok: true, committed: true, pushed: false, output }

  let p = await run(cwd, ['push'], undefined, 120_000)
  if (p.code !== 0 && /no upstream|has no upstream|--set-upstream/i.test(p.stderr)) {
    p = await run(cwd, ['push', '-u', 'origin', 'HEAD'], undefined, 120_000)
  }
  output += '\n' + (p.stderr || p.stdout).trim()
  return { ok: p.code === 0, committed: true, pushed: p.code === 0, output: output.trim() }
}

/** Diff dos arquivos escolhidos para mandar ao Claude (sem segredos), truncado. */
export async function diffForSuggestion(cwd: string, paths: string[], maxBytes = 60_000): Promise<string> {
  let out = ''
  for (const p of paths) {
    const d = await gitDiff(cwd, p)
    if (!d) continue
    if (d.secret) {
      out += `\n# ${p}: (conteúdo omitido: arquivo sensível)\n`
      continue
    }
    if (d.binary || d.tooLarge) {
      out += `\n# ${p}: (${d.binary ? 'binário' : 'diff grande demais'})\n`
      continue
    }
    out += `\n# ${d.status}: ${p}\n${d.text}\n`
    if (out.length > maxBytes) return out.slice(0, maxBytes) + '\n# (diff truncado)\n'
  }
  return out
}

/** Commits feitos nas branches locais no período; null = o git falhou. */
export async function gitCommitsBetween(cwd: string, since: Date, until: Date): Promise<DailyCommit[] | null> {
  if (!(await hasHead(cwd))) return []
  const me = (await run(cwd, ['config', 'user.email'])).stdout.trim().toLowerCase()
  const r = await run(cwd, [
    'log',
    'HEAD',
    '--branches',
    '--no-merges',
    '--max-count=200',
    `--since=${since.toISOString()}`,
    `--until=${until.toISOString()}`,
    '--format=%h%x1f%s%x1f%an%x1f%ae'
  ])
  if (r.code !== 0) return null
  return r.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, subject, name, email] = line.split('\x1f')
      return { hash, subject, author: me && email?.trim().toLowerCase() === me ? null : name || null }
    })
    .reverse()
}
