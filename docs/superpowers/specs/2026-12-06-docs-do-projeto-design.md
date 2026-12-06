# Docs do projeto no painel Vault (v1.6.0) — design

## Intenção

Ler a documentação do projeto (README, `docs/`, specs, planos, relatórios de
segurança) sem sair do cockpit. Hoje o painel Vault só lê arquivos dentro da
pasta do vault do Obsidian; os `.md` que vivem no repositório exigem abrir
editor ou Explorer.

Motivação imediata: o agente `ana-ferreira-security` passa a salvar o relatório
de auditoria em `docs/security/` do projeto, e esse relatório precisa ser
legível no cockpit.

## Objetivos

- Alternador **Vault | Projeto** no topo do painel Vault.
- Modo Projeto: árvore com todos os `.md` da pasta do projeto aberto, mesmo
  renderizador (`Markdown.tsx`), busca e live reload.
- Links relativos entre `.md` (`[spec](docs/x.md)`, `../README.md`, com ou sem
  `#âncora`) navegam dentro do painel.
- Modo escolhido fica salvo por projeto.
- Agente security ganha `Write` e salva relatório em `docs/security/`.

## Não-objetivos

- Editar arquivos ou marcar checklists no modo Projeto (arquivos versionados;
  edição fica no editor/Claude).
- Abrir `.md` arbitrário do disco (fora da pasta do projeto).
- Docs do projeto na paleta (`#` continua só vault).
- Mudar `vault.ts`: planejamentos, links de projeto, busca do vault ficam como estão.

## Anti-objetivos

- Ler qualquer coisa fora da pasta do projeto ou que não seja `.md`
  (path traversal, symlink saindo da raiz).
- Travar o app em repositório grande (indexar `node_modules`, builds).
- Regressão no modo Vault.

## Abordagens consideradas

| Abordagem | Troca | Decisão |
|---|---|---|
| **A. Alternador no VaultPanel + módulo `projectDocs.ts`** | Reaproveita UI/renderizador; módulo novo isolado, vault intocado | **Escolhida** |
| B. Aba "Docs" no painel inferior | Vê vault e doc lado a lado; painel baixo é ruim pra leitura e duplica UI | Descartada |
| C. `vault.ts` multi-raiz | Elegante; mexe no núcleo do vault, risco de regressão | Descartada |

## Como (decidido)

### Main — `src/main/projectDocs.ts` (novo)

- Raiz = pasta do projeto ativo (`ProjectInfo.path`). Um índice/watcher por vez:
  trocar de projeto (ou fechar o modo) descarta o anterior.
- Indexa só `*.md`. Ignora diretórios: `node_modules`, `.git`, `dist`, `out`,
  `build`, `coverage`, `.venv`, `venv`, `__pycache__`, `.next`, `.turbo`.
  Demais dot-folders também ignoradas, **exceto** `.claude` e `.github`
  (agentes, CLAUDE.md, templates de PR são documentação útil).
- Leitura: `realpath` do alvo precisa estar dentro do `realpath` da raiz;
  extensão `.md`; limite 512 KB (mesmo do vault). Symlinks não seguidos na varredura.
- Teto de 3000 arquivos no índice; acima disso trunca e sinaliza `truncated: true`.
- Live reload via chokidar com debounce de 250 ms (padrão do `vault.ts`).
- Funções de parsing de frontmatter/título reaproveitadas: extrair o que for
  necessário de `vault.ts` para um helper compartilhado (`markdownMeta.ts`) sem
  mudar comportamento do vault.

### IPC (`src/shared/ipc.ts`, preload)

```ts
docs: {
  index(projectId: string): Promise<DocsIndex | null>   // null = projeto inexistente
  note(projectId: string, path: string): Promise<VaultNote | null>
  search(projectId: string, query: string): Promise<VaultSearchHit[]>
  onChanged(cb: (c: DocsChange) => void): () => void
}
interface DocsIndex { projectId: string; notes: VaultNoteMeta[]; truncated: boolean }
interface DocsChange { projectId: string; paths: string[] }
```

`path` sempre relativo à raiz do projeto, com `/`. Reusa `VaultNote` /
`VaultNoteMeta` / `VaultSearchHit` (campo `projeto` fica `null`).

### Renderer — `VaultPanel.tsx`

- Seletor segmentado **Vault | Projeto** no cabeçalho do painel.
- Modo Projeto: esconde a seção "planejamentos em andamento" e o botão
  "abrir no Obsidian"; árvore, busca, histórico (voltar) e leitura iguais.
  Checklists renderizam desabilitados.
- Seleção inicial no modo Projeto: `README.md` da raiz, se existir.
- Seletor visível mesmo sem vault configurado (modo Projeto não depende do vault);
  sem vault, painel abre em Projeto.
- Links: wikilinks seguem o resolver atual; links Markdown relativos terminados
  em `.md` (com ou sem `#`) resolvem contra a pasta da nota atual e abrem no
  painel; inexistente → estilo "missing". Links `http(s)` seguem o fluxo atual
  (navegador do cockpit/sistema).
- Modo salvo por projeto no estado de layout por projeto (`vaultMode: 'vault' | 'project'`, default `'vault'`).

### Agente security (`~/.claude/agents/ana-ferreira-security.md`, fora do repo)

- `tools:` adiciona `Write`.
- Regra: `Write` só para o relatório; nunca código de produção, testes ou config.
- Path padrão: `docs/security/YYYY-MM-DD-<feature-slug>.md`; o CLAUDE.md do
  projeto pode sobrescrever. Cria a pasta se não existir.
- Mensagem de conclusão ao orchestrator já cita `Relatório em: [path]` — mantém.
- Relatório versionado: quem commita é o fluxo normal (security não commita;
  orchestrator/dev inclui no commit da feature).

## Testes

- Unit (vitest) para `projectDocs`: ignora diretórios listados, aceita `.claude`,
  rejeita path traversal (`../`), rejeita symlink para fora, rejeita não-`.md`,
  respeita limite de tamanho e teto de arquivos.
- Unit para resolução de links relativos `.md`.
- Manual: alternar modos, live reload ao editar um `.md`, troca de projeto.

## Deixado para o builder

- Visual exato do seletor (seguir estilo dos toggles existentes).
- Nome final do helper compartilhado de frontmatter.
- Release: bump para 1.6.0 + README (seguir commits de release anteriores).
