/** Tipos das telas Features, Segurança e Novo projeto (o cockpit mostra; os arquivos guardam). */

export type FeatureGroup = 'waiting' | 'approved' | 'progress' | 'planning' | 'archived'

/** Como o repositório foi ligado à pasta do vault. */
export type LinkSource = 'file' | 'saved' | 'name'

export interface VaultLink {
  /** Pasta do projeto no vault (relativa, com '/'); null = sem ligação. */
  folder: string | null
  source: LinkSource | null
  /** Pastas de projeto que existem no vault, para escolher à mão. */
  candidates: string[]
}

export type CriterionResult = 'passed' | 'failed' | 'manual' | 'missing' | 'todo' | 'other'

export interface Criterion {
  id: string
  type: 'auto' | 'manual'
  text: string
  /** Teste que cobre o critério ou, sem cobertura, como verificar. */
  how: string
  /** 'other' = fora da etapa conferida por último (feature dividida em etapas). */
  result: CriterionResult
  /** Etapa da feature que entrega o critério; null = feature sem etapas ou critério não citado nelas. */
  stage: number | null
}

/** 'waiting' = parada numa decisão sua (PR aberto, pergunta do orquestrador). */
export type StepState = 'done' | 'current' | 'waiting' | 'blocked' | 'pending' | 'unknown'

export interface FeatureStep {
  label: string
  who: string
  state: StepState
}

export interface FeatureSummary {
  /** Caminho da spec no vault. */
  path: string
  slug: string
  group: FeatureGroup
  /** Linha de apoio da lista. */
  sub: string
  /** Críticos abertos no relatório de segurança; null = sem relatório (ou sem o campo). */
  critical: number | null
}

export interface FeatureDetail extends FeatureSummary {
  title: string
  goal: string
  /** `status:` como está na nota. */
  status: string
  /** Formato anterior: sem IDs CA-NN, tipo e registro de aprovação. */
  legacy: boolean
  approvedAt: string | null
  /** A spec foi aprovada e mudou depois. */
  changedAfterApproval: boolean
  /** O que impede a aprovação (vazio = pode aprovar). */
  problems: string[]
  canApprove: boolean
  /** Pode ir para implementação (mesma regra do checar-cobertura.py). */
  canImplement: boolean
  /** A implementação já começou: não oferecer de novo. */
  started: boolean
  /** PR da feature inteira esperando você: depois do merge, dá para encerrar. */
  canClose: boolean
  /** Hash do que está na tela; a aprovação só vale se o arquivo ainda bater com ele. */
  hash: string
  criteria: Criterion[]
  cover: string
  /** Commit da cobertura.md. */
  coverCommit: string | null
  warnings: string[]
  steps: FeatureStep[]
  /** Quando o orquestrador gravou a etapa (etapa.md, hora local); '' = sem hora válida; null = etapas deduzidas. */
  stageAt: string | null
  notes: { label: string; path: string }[]
}

export interface FeatureList {
  link: VaultLink
  vaultAvailable: boolean
  features: FeatureSummary[]
}

export type Severity = 'critical' | 'secret' | 'high' | 'medium' | 'low'
export type SecretStatus = 'pending' | 'revoked' | 'false-positive'

export interface Finding {
  id: string
  kind: 'feature' | 'history'
  severity: Severity
  title: string
  detail: string
  file: string | null
  line: number | null
  /** Slug da feature ou commit do histórico. */
  origin: string
  /** Só do histórico. */
  secretStatus: SecretStatus | null
  resolved: boolean
  /** Nota de onde veio (só features). */
  notePath: string | null
}

export interface Protection {
  /** unknown = ainda não conferida; quick = só a configuração do git foi lida. */
  state: 'active' | 'inactive' | 'unknown'
  tested: boolean
  message: string
}

export interface SecurityView {
  vaultAvailable: boolean
  link: VaultLink
  protection: Protection
  findings: Finding[]
  /** O que não deu para ler. */
  notices: string[]
  /** Última varredura feita pelo cockpit nesta execução (ms). */
  scannedAt: number | null
}

export type DraftPhaseState = 'approved' | 'current' | 'next'

export interface DraftPhase {
  label: string
  state: DraftPhaseState
  answers: { q: string; a: string }[]
}

export interface ProjectDraft {
  path: string
  status: string
  updated: string | null
  phases: DraftPhase[]
  confirm: string[]
  /** Índice da fase em aberto. */
  current: number
  done: boolean
}

/** Passo do fim da entrevista, conferido no disco e no vault. */
export interface SetupItem {
  label: string
  done: boolean
  detail: string | null
}

/** Avisos do card na home. */
export interface ProjectAlerts {
  critical: number
  waiting: number
  secrets: number
  draft: boolean
}

export type ActionResult = { ok: true; message: string } | { ok: false; canceled: boolean; message: string }

export const PLANNER_AGENT = 'marina-lima-planner'
export const ORCHESTRATOR_AGENT = 'rafael-santos-orchestrator'
