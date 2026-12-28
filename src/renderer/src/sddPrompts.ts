import { withMention } from '@shared/agents'
import { PLANNER_AGENT, type FeatureDetail, type Finding } from '@shared/sdd'
import { FEATURE_SECTIONS } from '@shared/board'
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

/** O merge é do usuário; arquivar por último mantém a feature à vista até as notas estarem prontas. */
export function closeFeaturePrompt(path: string): string {
  return [
    `Fiz o merge do PR final da feature da spec \`${one(path)}\` do vault. Como orquestrador, faça o fechamento do ciclo da skill implementar-feature (Passo 9).`,
    'Antes, confirme no repositório que o PR foi mesmo mergeado e que não falta nenhuma etapa da feature. Se faltar algo, pare e me avise, sem mudar o vault.',
    'Tudo certo, registre a etapa com `checar-cobertura.py etapa <spec> encerramento`.',
    [
      'Atualize a documentação no vault, nesta ordem:',
      '1. memory.md: as decisões da feature que ainda não estão lá, como novos ADRs no fim da seção.',
      '2. modules/: a doc de cada módulo alterado, conferida com o código que foi para o merge.',
      '3. session-log.md: a entrada de fechamento no fim.',
      '4. Só depois disso, a spec com status arquivado e a pasta da feature em features/Arquivados/.',
      '5. index.md: a feature na seção Arquivadas e os módulos em dia.'
    ].join('\n'),
    'Não altere código, critérios, aprovado_em nem aprovacao_hash. No fim, liste as notas atualizadas e o que não conseguiu atualizar.'
  ].join('\n\n')
}

/** Testado com o Claude Code 2.1.358: sem isto, as perguntas vêm como texto e o quadro não tem o que mostrar. */
const boardRules = (part: string, total: number): string =>
  [
    'Eu respondo por um quadro no cockpit, não pelo terminal. Faça todas as perguntas com a ferramenta AskUserQuestion: até 4 por vez, cada uma com 2 a 4 opções, a recomendada primeiro e com "(Recomendada)" no fim do rótulo. Posso escrever outra resposta; quando não houver opções naturais, proponha palpites. Contradições e respostas vagas também viram pergunta.',
    `Comece o texto de cada pergunta com o número da ${part} entre colchetes, como [2/${total}].`,
    `Ao fim de cada ${part}, peça meu ok pela mesma ferramenta, numa pergunta só: cabeçalho "Aprovar fase", o resumo da ${part} dentro do texto da pergunta e as opções "Aprovar" e "Ajustar".`
  ].join(' ')

const FEATURE_BOARD = [
  boardRules('seção', FEATURE_SECTIONS.length),
  `As seções do quadro são: ${FEATURE_SECTIONS.map((s, i) => `${i + 1}. ${s.label}`).join('; ')}. Seção que não se aplica: diga isso no resumo e peça o ok dela junto com a próxima.`,
  'Aprovar uma seção não aprova a spec: a aprovação é minha, na tela Features. Não altere aprovado_em nem aprovacao_hash.'
].join('\n\n')

export const PLAN_FEATURE_PROMPT = `Quero planejar uma feature nova neste projeto. Siga a skill planejar-feature e comece pelas perguntas.\n\n${FEATURE_BOARD}`

/** Vem do fim da entrevista do projeto: a lista já existe, não faz sentido perguntar qual é. */
export const FIRST_FEATURE_PROMPT = `Quero planejar a primeira feature da seção "Features em ordem" da nota do projeto. Siga a skill planejar-feature e aproveite o que já foi decidido na entrevista do projeto, sem perguntar de novo.\n\n${FEATURE_BOARD}`

export const RESUME_FEATURE_PROMPT = `Continue o planejamento da feature de onde paramos, sem repetir o que já respondi.\n\n${FEATURE_BOARD}`

const PROJECT_BOARD = boardRules('fase', 6)

/** A skill só grava o rascunho quando a entrevista para; a ficha do cockpit precisa dele a cada fase. */
const DRAFT_EACH_PHASE =
  'O cockpit mostra o andamento pelo rascunho-planejamento.md no vault. A cada fase que eu aprovar, crie ou atualize esse arquivo no formato da skill planejar-projeto, com as respostas da fase e fase_concluida, antes de seguir para a próxima. Meu ok na fase já é a confirmação para gravar o rascunho; não pergunte de novo. Se não conseguir gravar, me avise.'

export const newProjectPrompt = (name: string): string =>
  `Vamos começar o projeto novo "${name}" do zero, nesta pasta vazia. Siga a skill iniciar-projeto, começando pela entrevista por fases.\n\n${PROJECT_BOARD}\n\n${DRAFT_EACH_PHASE}`

export const RESUME_PROJECT_PROMPT = `Retome a entrevista deste projeto novo a partir do rascunho-planejamento.md, seguindo a skill iniciar-projeto.\n\n${PROJECT_BOARD}\n\n${DRAFT_EACH_PHASE}`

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
