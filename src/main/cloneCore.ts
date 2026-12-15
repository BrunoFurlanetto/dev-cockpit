import type { CloneProgress } from '@shared/ipc'

const PHASES: Record<string, string> = {
  'Receiving objects': 'Recebendo objetos',
  'Resolving deltas': 'Montando histórico',
  'Updating files': 'Criando arquivos'
}

/** Último progresso reconhecido num trecho do stderr de `git clone --progress`. */
export function parseCloneProgress(text: string): CloneProgress | null {
  const last = [...text.matchAll(/(Receiving objects|Resolving deltas|Updating files):\s+(\d+)%/g)].at(-1)
  return last ? { phase: PHASES[last[1]], percent: Number(last[2]) } : null
}

/** Stderr do git → mensagem para o usuário. */
export function cloneErrorMessage(stderr: string): string {
  if (/ENOENT/.test(stderr)) return 'Git não encontrado. Instale o Git e reinicie o cockpit.'
  if (/repository .*not found/i.test(stderr)) return 'Repositório não encontrado ou sem acesso com o seu login do GitHub.'
  if (/could not read (Username|Password)|Authentication failed|returned error: 40[13]/i.test(stderr))
    return 'O GitHub recusou o acesso. Confira seu login do GitHub e tente de novo.'
  if (/Could not resolve host|Failed to connect|Connection (timed out|was reset)|Could not connect/i.test(stderr))
    return 'Sem conexão com o GitHub. Confira a internet e tente de novo.'
  if (/Filename too long/i.test(stderr)) return 'O repositório tem caminhos longos demais para o Windows nesta pasta.'
  if (/No space left/i.test(stderr)) return 'Sem espaço em disco.'
  const line = stderr
    .split(/[\r\n]+/)
    .reverse()
    .find((l) => /^(fatal|error):/i.test(l))
  return line ? `Falha ao clonar: ${line.replace(/^(fatal|error):\s*/i, '').slice(0, 200)}` : 'Falha ao clonar o repositório.'
}
