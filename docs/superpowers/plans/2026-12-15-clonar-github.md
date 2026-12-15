# Clonar projeto do GitHub — Implementation Plan

**Goal:** Botão na Home que clona um repositório do GitHub a partir do link e abre o projeto.

**Architecture:** Leitura do link em módulo puro compartilhado (o diálogo mostra o destino e o main valida de novo). O main roda `git clone` numa pasta temporária e renomeia no fim. IPC devolve um resultado e emite progresso.

**Tech Stack:** Electron 45, React 19, TypeScript 5, vitest. Sem dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-15-clonar-github-design.md`

## Global Constraints

- O main nunca usa o texto do link na linha de comando: a URL é remontada a partir de `owner` e `repo` validados.
- UI em pt-BR.

## Review Focus

- Pasta de destino já existe → aviso, conteúdo intacto.
- Cancelar no meio → processos do git encerrados, temporário apagado.
- Arquivos somente leitura do `.git` no Windows → a limpeza funciona.
- Link que não é de repositório (`github.com/dono`, gitlab) → botão desabilitado e recusa no main.
- Progresso do git chega com `\r` e em pedaços → vale o último percentual.

### Task 1: Link, progresso e erros

- [x] `src/shared/cloneLink.ts`: `parseCloneLink(input: string): CloneTarget | null`
- [x] `src/main/cloneCore.ts`: `parseCloneProgress(text: string): CloneProgress | null`, `cloneErrorMessage(stderr: string): string`
- [x] Testes em `tests/clone.test.ts`

### Task 2: Clone no main

- [x] `src/main/clone.ts`: `cloneRepo(projectsDir, target, onProgress): Promise<CloneResult>`, `cancelClone(): void`
- [x] Testes com repositório local real: sucesso, destino existente, origem inválida, cancelamento
- [x] IPC `projects:clone`, `projects:clone-cancel`, `projects:clone-progress`; cancelar ao sair do app

### Task 3: Interface

- [x] `CloneDialog.tsx`, botão na Home, ação na paleta, README
- [x] Conferir no app rodando
