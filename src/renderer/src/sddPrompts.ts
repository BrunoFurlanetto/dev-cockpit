import { withMention } from '@shared/agents'
import { PLANNER_AGENT, type FeatureDetail, type Finding } from '@shared/sdd'
import { stripControl } from './prPrompt'

/** Textos enviados ao Claude pelas telas Features, Segurança e Novo projeto. */

const one = (s: string): string => stripControl(s).replace(/\s+/g, ' ').trim()

export function adjustSpecPrompt(spec: Pick<FeatureDetail, 'path'>, request: string): string {
  return withMention(
    [
      `Ajuste a spec \`${one(spec.path)}\` do vault conforme o pedido abaixo. Não aprove a spec nem altere aprovado_em ou aprovacao_hash: a aprovação é minha, no cockpit.`,
      `Pedido:\n${stripControl(request.trim())}`
    ].join('\n\n'),
    PLANNER_AGENT
  )
}

export function implementSpecPrompt(path: string): string {
  return [
    `Implemente a feature da spec \`${one(path)}\` do vault seguindo a skill implementar-feature.`,
    'Antes de começar, confira a aprovação com o checar-cobertura.py; se não passar, pare e me avise.'
  ].join('\n\n')
}

export const PLAN_FEATURE_PROMPT = 'Quero planejar uma feature nova neste projeto. Siga a skill planejar-feature e comece pelas perguntas.'

/** A skill só grava o rascunho quando a entrevista para; a ficha do cockpit precisa dele a cada fase. */
const DRAFT_EACH_PHASE =
  'O cockpit mostra o andamento pelo rascunho-planejamento.md no vault. A cada fase que eu aprovar, crie ou atualize esse arquivo no formato da skill planejar-projeto, com as respostas da fase e fase_concluida, antes de seguir para a próxima. Meu ok na fase já é a confirmação para gravar o rascunho; não pergunte de novo. Se não conseguir gravar, me avise.'

export const newProjectPrompt = (name: string): string =>
  `Vamos começar o projeto novo "${name}" do zero, nesta pasta vazia. Siga a skill iniciar-projeto, começando pela entrevista por fases.\n\n${DRAFT_EACH_PHASE}`

export const RESUME_PROJECT_PROMPT = `Retome a entrevista deste projeto novo a partir do rascunho-planejamento.md, seguindo a skill iniciar-projeto.\n\n${DRAFT_EACH_PHASE}`

export const SAVE_DRAFT_PROMPT =
  'Vamos parar por aqui. Salve ou atualize o rascunho-planejamento.md do projeto no vault com o que já respondi; esta mensagem é a confirmação para gravar.'

/** Só arquivo, linha, commit e tipo: o valor nunca passa pelo cockpit. */
export function fixFindingPrompt(f: Finding): string {
  const where = f.file ? `${one(f.file)}${f.line ? `:${f.line}` : ''}` : null
  if (f.kind === 'history')
    return [
      `Siga a skill tratar-segredo para um segredo encontrado no histórico do git: ${one(f.title)}.`,
      `Arquivo: ${where ?? 'não informado'}. Commit: ${one(f.origin)}.`,
      'Nunca mostre o valor do segredo, não abra .env e não reescreva o histórico sem minha confirmação.'
    ].join('\n')
  return [
    `Corrija o achado de segurança da feature ${one(f.origin)}: ${one(f.title)}.`,
    where ? `Onde: ${where}.` : '',
    f.detail ? `Detalhe do relatório: ${one(f.detail)}` : '',
    f.notePath ? `Relatório completo no vault: \`${one(f.notePath)}\`.` : '',
    'Escreva um teste que falhe antes da correção e resuma o que mudou.'
  ]
    .filter(Boolean)
    .join('\n')
}
