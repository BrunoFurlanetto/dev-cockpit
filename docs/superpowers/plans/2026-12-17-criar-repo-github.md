# Criar repositório no GitHub — Implementation Plan

**Goal:** Botão na Home que cria um repositório na conta do GitHub, clona e abre o projeto.

**Architecture:** Validação do nome em módulo puro compartilhado (o diálogo e o main usam a mesma regra). O main cria o repositório via REST com o token de `withTokenFallback` e passa o resultado para `cloneRepo`, que já cuida de temporário, progresso, cancelamento e abertura da aba.

**Tech Stack:** Electron 45, React 19, TypeScript 5, vitest. Sem dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-17-criar-repo-github-design.md`

## Global Constraints

- O token nunca sai do processo main nem aparece em mensagem ou log.
- O clone usa a URL remontada a partir de `owner.login` e `name` da resposta da API, nunca o texto digitado.
- Nada é apagado no GitHub, nem em caso de falha.
- UI em pt-BR.

## Review Focus

- Pasta local já existe → recusa antes de chamar a API; nada criado no GitHub.
- Nome inválido → botão desabilitado e recusa também no main.
- 401/403/422 → mensagens distintas; 403 explica escopo `repo`/`public_repo`.
- Criação ok + clone falhou → link do repositório e "clonar de novo"; repositório remoto intacto.
- Clone em andamento → Criar desabilitado.

### Task 1: Partes puras e testes

- [x] `src/shared/repoName.ts`: `validateRepoName(name: string): string | null` (mensagem de erro ou null)
- [x] `src/main/githubCore.ts`: `createRepoErrorMessage(status: number, body: unknown): string`
- [x] Testes em `tests/createRepo.test.ts`

### Task 2: Criação no main

- [x] `src/main/github.ts`: `createRepository(name, isPrivate)` via `POST /user/repos` com `auto_init: true`; `parseCreatedRepo` em `githubCore.ts` remonta a URL a partir de `owner.login`/`name`
- [x] `src/main/createRepo.ts`: `createAndClone(projectsDir, name, isPrivate, deps)` — checa nome, pasta e clone em andamento antes da API; uma nova tentativa de clone após ~2 s; `cancelCreate()` vale também para a espera
- [x] IPC `projects:create-repo` em `src/main/index.ts`, progresso pelo canal do clone; cancelar e sair do app chamam `cancelCreate()`
- [x] Tipos em `src/shared/ipc.ts` e exposição em `src/preload/index.ts`
- [x] Testes do fluxo com API e clone simulados: sucesso, pasta existente, erro da API, clone falhando, cancelamento

### Task 3: Interface

- [ ] `src/renderer/src/components/CreateRepoDialog.tsx`, botão `+ novo` na Home, ação na paleta
- [ ] README
- [ ] Conferir no app rodando
