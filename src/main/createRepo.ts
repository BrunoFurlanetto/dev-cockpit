import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { CloneResult, CreateRepoResult } from '@shared/ipc'
import type { CloneTarget } from '@shared/cloneLink'
import { validateRepoName } from '@shared/repoName'
import type { CreatedRepo } from './githubCore'

/**
 * Cria um repositório na conta do GitHub e o clona para a pasta de projetos.
 * Tudo o que pode falhar localmente é checado antes de chamar a API, para não
 * deixar um repositório remoto órfão. Nada é apagado no GitHub: se o clone não
 * terminar, o usuário recebe o link do repositório criado.
 */

export interface CreateRepoDeps {
  create(name: string, isPrivate: boolean): Promise<{ ok: true; repo: CreatedRepo } | { ok: false; message: string }>
  clone(target: CloneTarget): Promise<CloneResult>
  cloneBusy(): boolean
  delay?(ms: number): Promise<void>
}

/** O GitHub às vezes leva um instante para servir o repositório recém-criado. */
const CLONE_RETRY_MS = 2000

let creating = false
let canceled = false

/** Cancelar no diálogo também vale para a espera entre as tentativas de clone. */
export function cancelCreate(): void {
  if (creating) canceled = true
}

export async function createAndClone(projectsDir: string, name: string, isPrivate: boolean, deps: CreateRepoDeps): Promise<CreateRepoResult> {
  const fail = (message: string, wasCanceled = false, repoUrl?: string): CreateRepoResult =>
    repoUrl ? { ok: false, canceled: wasCanceled, message, repoUrl } : { ok: false, canceled: wasCanceled, message }

  const invalid = validateRepoName(name)
  if (invalid) return fail(invalid)
  if (creating) return fail('Já há uma criação de repositório em andamento.')
  if (deps.cloneBusy()) return fail('Já há um clone em andamento.')
  creating = true
  canceled = false
  try {
    const dir = projectsDir ? await fs.stat(projectsDir).catch(() => null) : null
    if (!dir?.isDirectory()) return fail('A pasta de projetos não existe ou não pôde ser lida.')
    const exists = await fs.access(join(projectsDir, name)).then(() => true, () => false)
    if (exists) return fail(`Já existe uma pasta "${name}" nos seus projetos.`)

    const created = await deps.create(name, isPrivate)
    if (!created.ok) return fail(created.message)
    const repo = created.repo

    let r = await deps.clone(repo)
    if (!r.ok && !r.canceled) {
      await (deps.delay ?? ((ms) => new Promise<void>((res) => setTimeout(res, ms))))(CLONE_RETRY_MS)
      r = canceled ? { ok: false, canceled: true, message: 'Clone cancelado.' } : await deps.clone(repo)
    }
    if (r.ok) return r
    if (r.canceled) return fail('O repositório foi criado no GitHub, mas o clone foi cancelado.', true, repo.htmlUrl)
    return fail(`O repositório foi criado no GitHub, mas o clone falhou: ${r.message}`, false, repo.htmlUrl)
  } finally {
    creating = false
  }
}
