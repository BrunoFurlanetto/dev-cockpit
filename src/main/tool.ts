import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'

export interface ToolResult {
  /** Código de saída; null = não executou (programa ausente, tempo esgotado). */
  code: number | null
  stdout: string
  stderr: string
}

/** Executa um programa sem shell: argumentos nunca são interpretados. */
export function runTool(cmd: string, args: string[], cwd: string, timeoutMs = 60_000): Promise<ToolResult> {
  return new Promise((done) => {
    execFile(
      cmd,
      args,
      { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C.UTF-8' } },
      (err, stdout, stderr) => {
        const code = !err ? 0 : typeof err.code === 'number' && !err.killed ? err.code : null
        done({ code, stdout, stderr })
      }
    )
  })
}

/** Pythons do PATH; o de WindowsApps é só um atalho para a loja. */
export function pythonCommands(): { cmd: string; args: string[] }[] {
  const exe = process.platform === 'win32' ? 'python.exe' : 'python3'
  const found = (process.env['PATH'] ?? '')
    .split(delimiter)
    .filter((d) => d && !/[\\/]WindowsApps[\\/]?$/i.test(d))
    .map((d) => join(d, exe))
    .filter((p) => existsSync(p))
    .map((cmd) => ({ cmd, args: [] as string[] }))
  return process.platform === 'win32' ? [...found, { cmd: 'py', args: ['-3'] }] : found
}

/** sh do Git for Windows: o `bash` do System32 é o do WSL e não enxerga os mesmos caminhos. */
export async function gitShell(cwd: string): Promise<string | null> {
  if (process.platform !== 'win32') return 'sh'
  const r = await runTool('git', ['--exec-path'], cwd, 10_000)
  if (r.code !== 0) return null
  for (let dir = resolve(r.stdout.trim()); dirname(dir) !== dir; dir = dirname(dir)) {
    const sh = join(dir, 'bin', 'sh.exe')
    if (existsSync(sh)) return sh
  }
  return null
}
