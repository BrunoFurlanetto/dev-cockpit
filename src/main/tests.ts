import { spawn } from 'node:child_process'
import type { TestResult } from '@shared/ipc'
import { resolveShellPath } from './pty'

/**
 * Captura o resultado do último comando de teste de cada projeto (saída + código)
 * e gera mensagens de commit com `claude -p`.
 */

const TAIL_BYTES = 16 * 1024
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g

const results = new Map<string, TestResult>()

export function isTestCommand(commandId: string, label: string): boolean {
  return /(^|[:\s_./-])test(s)?($|[:\s_./-])/i.test(commandId) || /(^|\s)test(s)?($|\s)/i.test(label)
}

const PT: Record<string, string> = {
  passed: 'passaram',
  failed: 'falharam',
  skipped: 'pulados',
  errors: 'erros',
  error: 'erro',
  xfailed: 'falhas esperadas',
  xpassed: 'passaram inesperadamente',
  deselected: 'desmarcados',
  warnings: 'avisos',
  warning: 'aviso',
  todo: 'pendentes'
}

function translate(s: string): string {
  return s.replace(/\b(passed|failed|skipped|errors|error|xfailed|xpassed|deselected|warnings|warning|todo)\b/g, (w) => PT[w] ?? w)
}

/** Linha de resumo para os formatos mais comuns (unittest/Django, pytest, jest, vitest). */
export function summarize(output: string, exitCode: number): { summary: string; passed: boolean } {
  // O ConPTY troca sequências de espaços por "cursor à frente" (ESC [ n C): vira espaço de novo.
  // Posicionamento de cursor (ESC [ l;c H) também separa linhas na saída do ConPTY.
  const text = output
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[(\d*)C/g, (_m, n: string) => ' '.repeat(Math.min(Number(n || 1), 200)))
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[\d*(;\d*)?[Hf]/g, '\n')
    .replace(ANSI, '')
    .replace(/\r/g, '')
  const passed = exitCode === 0

  const ran = text.match(/Ran (\d+) tests? in ([\d.]+)s/)
  if (ran) {
    const failed = text.match(/FAILED \(([^)]*)\)/)
    if (failed) return { summary: `falhou (${failed[1]}) · ${ran[1]} testes · ${ran[2]}s`, passed: false }
    return { summary: `${ran[1]} passaram · ${ran[2]}s`, passed }
  }

  const py = [...text.matchAll(/=+ (.*?(?:passed|failed|error|errors|skipped).*?) in ([\d.]+)s/g)].pop()
  if (py) return { summary: `${translate(py[1])} · ${py[2]}s`, passed }

  const jest = [...text.matchAll(/^\s*Tests:\s*(.+)$/gm)].pop()
  if (jest) return { summary: translate(jest[1].trim()), passed }

  const vitest = [...text.matchAll(/^\s*Tests\s+(.+?)\s*$/gm)].pop()
  if (vitest) return { summary: translate(vitest[1].replace(/\(\d+\)/g, '').trim()), passed }

  return { summary: passed ? 'passou (código 0)' : `falhou (código ${exitCode})`, passed }
}

/** Coletor de saída para uma aba de comando de teste. */
export function testCollector(projectId: string, commandId: string, label: string, onDone: (r: TestResult) => void) {
  let tail = ''
  return {
    data(chunk: string): void {
      tail = (tail + chunk).slice(-TAIL_BYTES)
    },
    exit(exitCode: number): void {
      const { summary, passed } = summarize(tail, exitCode)
      const r: TestResult = { commandId, label, exitCode, summary, passed, at: Date.now() }
      results.set(projectId, r)
      onDone(r)
    }
  }
}

export function lastTestResult(projectId: string): TestResult | null {
  return results.get(projectId) ?? null
}

/** Pede ao Claude (modo não interativo) uma mensagem de commit para o diff. */
export function suggestCommitMessage(cwd: string, claudeCommand: string, diff: string): Promise<string> {
  const prompt =
    'Escreva a mensagem de commit para as alterações do diff recebido na entrada padrão. ' +
    'Formato: primeira linha "tipo(escopo): mensagem imperativa curta" (tipos: feat, fix, refactor, test, docs, chore, perf, style), ' +
    'em português do Brasil; depois uma linha em branco e até 4 tópicos curtos com "- " se ajudarem. ' +
    'Responda apenas com a mensagem, sem comentários e sem blocos de código.'
  const cmd = `${claudeCommand} -p '${prompt.replace(/'/g, "''")}'`
  return new Promise((resolvePromise, reject) => {
    const child = spawn(resolveShellPath(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', cmd], {
      cwd,
      windowsHide: true,
      env: { ...process.env }
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (c: Buffer) => out.push(c))
    child.stderr.on('data', (c: Buffer) => err.push(c))
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('O Claude demorou demais para responder.'))
    }, 120_000)
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const text = Buffer.concat(out).toString('utf8').replace(ANSI, '').trim()
      if (code !== 0 || !text) {
        const msg = Buffer.concat(err).toString('utf8').replace(ANSI, '').trim()
        reject(new Error(msg.split('\n').slice(-3).join(' ') || `claude terminou com código ${code}`))
        return
      }
      resolvePromise(text.replace(/^```\w*\n?|\n?```$/g, '').trim())
    })
    child.stdin.end(diff)
  })
}
