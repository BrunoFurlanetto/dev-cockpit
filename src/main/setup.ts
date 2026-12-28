import { constants, promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { SetupItem } from '@shared/sdd'
import { loadSpecs, vaultLink } from './features'
import { protectionOf } from './security'
import { notesUnder } from './vault'

/** Lista "Ao terminar" do projeto novo: confere os arquivos de verdade, sem abrir nenhum .env. */

const VAULT_NOTES = ['memory.md', 'session-log.md', 'index.md']

/** A nota do projeto traz ao menos uma feature numerada em "Features em ordem". */
export function hasFeatureList(note: string): boolean {
  let inside = false
  for (const l of note.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(l)) inside = /features em ordem/i.test(l)
    else if (inside && /^\s*\d+[.)]\s+[^\s[]/.test(l)) return true
  }
  return false
}

const missingText = (missing: string[]): string | null => (missing.length ? `falta ${missing.join(', ')}` : null)

export async function projectSetup(projectId: string, cwd: string): Promise<SetupItem[]> {
  const has = (p: string): Promise<boolean> => fs.access(join(cwd, p), constants.F_OK).then(() => true, () => false)
  const repo: string[] = []
  // .git da própria pasta: dentro de outro repositório não conta.
  for (const f of ['.git', '.gitignore', '.env.example']) if (!(await has(f))) repo.push(f)
  const [{ folder }, claudeMd, sharedRules] = await Promise.all([vaultLink(projectId, cwd), has('CLAUDE.md'), has('.claude/rules/agentes-bruno.md')])
  const protection = repo.includes('.git') ? null : await protectionOf(projectId, cwd)
  const prefix = folder ? `${folder}/`.toLowerCase() : ''
  const top = folder ? notesUnder(folder).filter((n) => !n.path.slice(prefix.length).includes('/')) : []
  const names = new Set(top.map((n) => n.path.slice(prefix.length).toLowerCase()))
  const notes = VAULT_NOTES.filter((n) => !names.has(n))
  const feature = folder !== null && (loadSpecs(folder).length > 0 || top.some((n) => hasFeatureList(n.raw)))
  return [
    { label: 'Repositório com .gitignore e .env.example', done: !repo.length, detail: missingText(repo) },
    {
      label: 'Proteção contra segredos ativa',
      done: protection?.state === 'active',
      detail: !protection ? 'depende do repositório' : protection.state !== 'active' ? protection.message : protection.tested ? 'testada pelo cockpit' : 'hooks configurados; dá para testar na tela Segurança'
    },
    { label: 'Notas do projeto no Vault', done: folder !== null && !notes.length, detail: folder ? missingText(notes) : 'sem pasta no vault' },
    { label: 'CLAUDE.md com o time de agentes', done: claudeMd || sharedRules, detail: null },
    { label: 'Primeira feature pronta para a Marina', done: feature, detail: feature ? null : 'falta a lista de features na nota do projeto' }
  ]
}
