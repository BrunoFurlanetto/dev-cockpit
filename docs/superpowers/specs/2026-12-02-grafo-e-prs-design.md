# Dev Cockpit 1.2.0 — Grafo do codebase, PRs abertos, Finalizar sessão e correção de atalhos

Data: 2026-12-02 · Base: 1.1.1

## Intenção

Quatro mudanças independentes entre si. As duas maiores:

1. **Grafo do codebase para os agentes.** O cockpit entrega o CodeGraph às sessões do Claude Code que ele abre, para que os agentes localizem símbolos, chamadas e impacto de mudanças com menos tokens e menos leituras de arquivo. É infraestrutura: quem consome são os agentes, não a tela.
2. **PRs abertos do projeto, só leitura.** Ver no cockpit os PRs abertos do repositório e os comentários de cada um (gerais e inline), e mandar um ou mais comentários para uma sessão do Claude corrigir. O fluxo de Bruno hoje é: ler o comentário do PR → passar para o Claude corrigir. O cockpit encurta esse caminho.

E duas menores:

3. **Botão "Finalizar sessão".** Hoje Bruno digita à mão uma mensagem pedindo ao Claude para finalizar a sessão (registrar no vault o que for preciso). O botão envia essa mensagem e, quando o Claude termina de registrar, encerra o Claude e fecha a aba.
4. **Correção: atalhos com setas e teclas de navegação.** Configurar Alt+← / Alt+→ para navegar entre abas não funciona: o campo de captura ignora a tecla em silêncio.

## Objetivos

- Toda sessão do Claude aberta pelo cockpit, num projeto com git, tem o MCP do CodeGraph disponível, sem o usuário configurar nada fora do cockpit.
- O índice do projeto é criado na primeira abertura e se mantém atualizado sozinho.
- Os agentes do usuário que têm lista de ferramentas fechada podem passar a usar o grafo com um clique e uma confirmação.
- No projeto aberto, um item **PRs** na barra lateral mostra os PRs abertos do repositório do GitHub e, em cada PR, todos os comentários: conversa geral, resumos de review e comentários inline agrupados por thread, com arquivo, linha, trecho do diff, respostas e estado (resolvida / desatualizada).
- Um botão **Enviar ao Claude** manda um ou vários comentários para uma sessão nova ou existente, via modal de prompt editável.

## Fora do escopo (não-objetivos)

- Interagir com o PR: responder, aprovar, resolver thread, mergear, criar PR.
- PRs fechados ou mergeados.
- Visualização do grafo no cockpit e análise de impacto na tela de revisão.
- Provedores além do GitHub (GitLab, Bitbucket).
- Memória persistente, Marina embutida e demais ideias do "2.0" discutidas antes: ficaram para depois.

## Anti-objetivos (falha mesmo funcionando)

- Alterar `~/.claude`, `.claude/` do projeto ou o `.gitignore` versionado sem o usuário pedir. A única exceção é o botão "Liberar nos agentes", sempre com prévia e confirmação.
- Rodar `codegraph install` (ele reescreve a configuração dos agentes do usuário).
- Exibir, registrar em log ou gravar em disco em texto claro o token do GitHub.
- Deixar a sessão do Claude sem abrir porque o CodeGraph falhou. Grafo é opcional: falhou, a sessão abre sem ele e o rodapé mostra o erro.

## Restrições

- Electron + electron-vite + React + TypeScript, como o resto do app. Windows primeiro.
- Endpoints locais só em `127.0.0.1` (regra de segurança do SPEC).
- O cockpit nunca lê nem exibe conteúdo de `.env` (regra do SPEC). O trecho de diff dos comentários vem da API do GitHub; isso não muda a regra para arquivos locais.
- Sem dependência nova obrigatória para o usuário além do próprio `codegraph` (instalado pelo cockpit, com confirmação).

## Abordagens consideradas

### Grafo

| Abordagem | Resultado |
|---|---|
| **CodeGraph via MCP injetado por sessão** | **Escolhida.** Tem MCP, atualização automática (`codegraph serve --mcp` observa os arquivos), suporte a Windows e runtime próprio, sem compilação nativa. |
| Graphify | Descartada: gera relatório/grafo estático, não serve para consulta dos agentes durante a sessão. |
| Indexador próprio com tree-sitter | Descartada: refaria o CodeGraph. |
| Rodar `codegraph install` | Descartada: altera a configuração dos agentes do usuário (anti-objetivo). |

### Dados dos PRs

| Abordagem | Resultado |
|---|---|
| **A. API GraphQL do GitHub com o token do Git Credential Manager** | **Escolhida por Bruno.** Zero configuração (o git já usa o GCM nesta máquina), uma consulta traz PRs, comentários, threads, respostas e estado resolvida/desatualizada. Fallback: token manual guardado com `safeStorage`. |
| B. `gh` CLI | Descartada: não está instalado aqui e viraria dependência para todo usuário. |
| C. API REST + token manual | Descartada: não informa se a thread está resolvida, exige mais chamadas e criar token. |

## Design — Parte 1: Grafo do codebase

### Detecção e instalação
- Ao iniciar, o main procura `codegraph` no PATH (`codegraph --version`).
- Ausente: o rodapé mostra "grafo: não instalado" com ação **Instalar**, que pede confirmação e roda `npm i -g @colbymchenry/codegraph` numa aba de terminal (o usuário vê a saída). Sem npm, a ação mostra o comando do instalador oficial para o usuário rodar.
- Versão desatualizada não bloqueia nada; o CodeGraph avisa o agente sozinho quando o índice foi feito por versão antiga.

### Índice por projeto
- Ao abrir um projeto com git e `codegraph` disponível: se não existir `.codegraph/` na raiz, roda `codegraph init` em segundo plano (processo filho, sem aba) e mostra "grafo: indexando" no rodapé.
- Antes do primeiro `init`, acrescenta `.codegraph/` ao `.git/info/exclude` do projeto, se ainda não estiver lá. É local, não entra em commit e não toca no `.gitignore` versionado.
- A atualização contínua é do próprio CodeGraph (watcher do `serve --mcp`). O cockpit não observa arquivos para isso.
- Ação **Reindexar** no rodapé: roda `codegraph index` na raiz.
- Estados no rodapé, por projeto ativo: `não instalado` · `indexando` · `pronto` · `erro` (com a mensagem no título do elemento).

### Injeção nas sessões
- O cockpit grava um arquivo de configuração MCP em `userData` (ex.: `cockpit-mcp.json`) com um servidor `codegraph` que roda `codegraph serve --mcp`. O `cwd` da sessão já é a pasta do projeto.
- `claudeArgs()` em `src/main/claudeHooks.ts` acrescenta `--mcp-config '<arquivo>'` quando o `codegraph` está instalado e o projeto tem índice pronto. Nunca usa `--strict-mcp-config`: os MCPs do usuário continuam.
- Sessões abertas antes de o índice ficar pronto não ganham o grafo; as próximas sim. (Decisão do builder: aviso discreto, ou nada.)
- **Várias sessões no mesmo projeto**: suportado pelo próprio CodeGraph. Por padrão, ele mantém **um daemon de fundo por projeto** (único processo que escreve no índice, com um só watcher), e cada `codegraph serve --mcp` extra faz proxy para esse daemon. O índice usa SQLite em modo WAL, então leituras concorrentes não travam. O cockpit **não** gerencia servidor nem porta e **nunca** define `CODEGRAPH_NO_DAEMON` (com essa variável, só um `serve --mcp` por projeto seria permitido). Fonte: README do CodeGraph, seção de problemas comuns.
- **Reindexar com sessões abertas**: `codegraph index` respeita o lock do índice. Se o lock estiver ocupado, o rodapé mostra a mensagem do CodeGraph em vez de forçar. O cockpit não roda `codegraph unlock` sozinho.

### Botão "Liberar nos agentes"
- Fica nas configurações do cockpit (seção Grafo) e também como ação no rodapé quando há agentes bloqueados.
- Varre `~/.claude/agents/*.md` e `<projeto>/.claude/agents/*.md`. Para cada agente com `tools:` no frontmatter que não inclui `mcp__codegraph`, lista o arquivo e a linha antes/depois.
- Agentes sem `tools:` (herdam tudo) não aparecem: já têm acesso.
- Confirmação explícita mostrando a lista. Só então reescreve **apenas a linha `tools:`**, preservando o restante do arquivo byte a byte.
- Backup de cada arquivo alterado em `userData/agent-backups/<data-hora>/` (com o caminho original registrado), **nunca** ao lado do arquivo: um `.bak` dentro de `<projeto>/.claude/agents/` apareceria no `git status` e poderia entrar num commit. Ação **Desfazer última liberação** restaura a partir desse backup.
- Agentes cujo `tools:` não dá para editar com segurança (formato inesperado) aparecem como "editar à mão" e não são tocados.

## Design — Parte 2: PRs abertos

### Repositório e autenticação
- Repositório: URL do remote `origin` do projeto, normalizada para `owner/repo`. Remote fora do github.com, ou sem remote: o painel mostra "PRs disponíveis só para repositórios do GitHub" e nada mais.
- Token, em ordem:
  1. `git credential fill` com `protocol=https`, `host=github.com` (o Git Credential Manager devolve o token do login existente). Rodar com `GIT_TERMINAL_PROMPT=0` e `GCM_INTERACTIVE=never`, para nunca abrir prompt de login escondido.
     - **Sempre fora da pasta do projeto** (cwd = `userData`), para usar só a configuração global do git. Motivo: no fluxo de agentes de Bruno, um repo pode ficar temporariamente com `credential.helper ""` local e o token de um agente embutido no remote. A consulta de PRs usa a conta global do GCM (a do dono da máquina), não a do agente.
  2. Token manual informado nas configurações, cifrado com `safeStorage` do Electron e guardado em `userData`.
- Se o remote tiver token embutido na URL (`https://<token>@github.com/...`), o cockpit **não** o usa nem o exibe; usa só `owner/repo`.
- O token fica só no processo main. O renderer nunca recebe o token, só os dados já consultados.
- Erros: sem credencial → painel pede o token manual; 401/403 → "credencial sem acesso a este repositório"; limite de requisições → mostra quando libera.

### Consulta
- Uma consulta GraphQL por atualização do painel: PRs abertos do repositório com número, título, autor, branch, data, rascunho, contagem de comentários; e, para o PR selecionado: comentários gerais da conversa, reviews com corpo e estado, e `reviewThreads` com `isResolved`, `isOutdated`, `path`, `line`/`originalLine`, `diffHunk` e os comentários da thread (autor, corpo em markdown, data, link).
- Paginação: buscar até um limite razoável (ex.: 50 PRs abertos, 100 threads por PR) e indicar "há mais no GitHub" com link quando passar disso. (Limites exatos: decisão do builder.)
- Atualização: ao abrir o painel, botão **Atualizar**, e a cada 5 minutos enquanto o painel estiver visível e a janela em foco. Sem atualização em segundo plano com o painel fechado.
- Badge no item **PRs** da barra lateral com o número de PRs abertos. Para não ficar vazio até a primeira abertura do painel, o cockpit faz **uma consulta leve (só a lista) ao abrir o projeto**; depois o badge segue as consultas do painel. Fora isso, nada de polling com o painel fechado.

### Tela
```
┌ PRs ──────────────────────┬──────────────────────────────────────────────┐
│ #42 Ajusta layout   ●3    │ #42 Ajusta layout · pedro · feature/x → main │
│ #40 Corrige timer   ●1    │ [Geral] [Inline (5)]       ⟳  Abrir no GitHub│
│ #37 (rascunho) Docker     │──────────────────────────────────────────────│
│                           │ ☐ src/main/time.ts:88   desatualizada        │
│                           │   │ @@ -80,6 +80,9 @@ …                      │
│                           │   pedro: aqui o timer não pausa no blur      │
│                           │     ↳ bruno: vou ver                         │
│                           │ ☐ src/renderer/App.tsx:612   resolvida       │
│                           │──────────────────────────────────────────────│
│                           │ [Enviar ao Claude (1 selecionado)]           │
└───────────────────────────┴──────────────────────────────────────────────┘
```
- Coluna da esquerda: lista de PRs abertos (rascunhos marcados), com contagem de comentários.
- Direita, PR selecionado, duas abas:
  - **Geral**: comentários da conversa e reviews (autor, estado da review, corpo), em ordem cronológica. Markdown renderizado com o componente `Markdown` existente.
  - **Inline**: threads agrupadas por arquivo; cada uma com caminho:linha, etiquetas *resolvida* / *desatualizada*, trecho do `diffHunk` (reaproveitando o estilo do `DiffView`) e os comentários da thread em ordem. Threads resolvidas aparecem recolhidas por padrão.
- Link "Abrir no GitHub" no PR e em cada comentário (abre no navegador externo).
- Nenhuma ação que escreva no GitHub.

### Enviar ao Claude
- Cada comentário geral e cada thread inline tem uma caixa de seleção. Botão **Enviar ao Claude (N selecionados)** e, em cada item, atalho para enviar só ele.
- Abre o modal de prompt existente, generalizado: hoje o `PromptDialog` recebe uma `VaultNote`; passa a aceitar uma "origem" (nota do vault ou comentários de PR), mantendo o comportamento atual para notas.
- Prompt gerado para PR (editável antes de enviar):
  - cabeçalho: PR `#N título` (link) e branch
  - para cada item: tipo (geral / inline), autor, arquivo:linha (inline), trecho do diff (inline), corpo do comentário e respostas da thread
  - instrução padrão: corrigir no código local o que os comentários pedem; antes, conferir se a branch atual é a do PR e avisar se não for; ao final, resumir o que mudou por comentário
  - modos "planejar antes" / "implementar direto", como no fluxo atual
- Destino: sessão nova ou existente do projeto, com o mesmo mecanismo do "Implementar com Claude" (`onSend`).

## Design — Parte 3: Botão "Finalizar sessão"

### Onde fica
- Botão na barra da aba de terminal, **só em sessões do Claude**. Também como ação na paleta (Ctrl K), aplicada à sessão ativa.
- Desabilitado enquanto a sessão está `working` ou `approval` (estado já conhecido pelos hooks em `claudeHooks.ts`), para não atravessar uma resposta em andamento.

### Mensagem
- Texto configurável nas configurações (campo "Mensagem de finalização"), enviado à sessão como se o usuário tivesse digitado e apertado Enter.
- Padrão, até Bruno trocar pela mensagem que usa hoje: "Finalize esta sessão: registre o que for necessário seguindo o protocolo de fechamento de sessão do projeto. Não inicie nenhuma tarefa nova."
- O texto é do usuário; o cockpit não sabe nada de vault. Funciona com qualquer setup.

### Encerrar e fechar
Fluxo, por sessão:
1. Clique → a sessão entra no estado local `finalizing` (rótulo **FINALIZANDO** na aba) e a mensagem é enviada.
2. O Claude responde e registra. O cockpit espera o próximo hook `Stop` dessa sessão.
3. No `Stop`: toast "Fechando sessão em 5 s · **Cancelar**". Sem cancelamento, o cockpit envia `/exit` ao Claude, espera o processo terminar (com limite de alguns segundos; depois encerra o pty) e fecha a aba.
4. Casos que **não** fecham:
   - a sessão entra em `approval` ou recebe `Notification` pedindo algo: o fechamento é suspenso, a aba mostra AGUARDANDO como hoje, e o fluxo volta ao passo 2 quando o usuário responder;
   - o usuário digita na sessão durante o `finalizing`: cancela o fechamento automático (ele está conversando, não finalizando);
   - **Cancelar** no toast: a sessão continua aberta, sai do `finalizing`.
- Sessão sem hooks (fallback por inatividade): o botão funciona, mas não fecha sozinho. Mostra "Registro enviado; feche a aba quando terminar."
- Fechar a aba por aqui segue o mesmo caminho do fechamento manual de aba (remove da sessão salva, para o cronômetro do projeto se for a última, etc.).

## Design — Parte 4: Correção dos atalhos

### Causa
- `keyName()` em `src/renderer/src/shortcuts.ts` só reconhece letras, dígitos, F1–F12 e alguns símbolos. Para setas devolve `null`, e o campo de captura (`Setup.tsx`) trata `null` como "só modificador" e continua esperando, sem aviso.
- `isValidCombo()` em `src/shared/shortcuts.ts` usa a mesma lista restrita, então a combinação seria descartada ao salvar ou ao carregar a config.

### Correção
- Aceitar, nas duas funções: `ArrowLeft/Right/Up/Down` (nomes `Left`, `Right`, `Up`, `Down`), `Home`, `End`, `PageUp`, `PageDown`, `Insert`, `Delete`, `Backspace`, além do que já existe. Mantém a regra: sem Ctrl/Alt, só F1–F12.
- Exibição em `formatCombo`: setas como `←` `→` `↑` `↓`.
- Captura: tecla não modificadora e não suportada mostra "tecla não suportada" em vez de esperar em silêncio. Só modificador continua esperando, como hoje.
- Bruno vai configurar **Alt+→ / Alt+←** para próxima/anterior aba. Efeito conhecido e aceito: no terminal, Alt+← / Alt+→ (pular palavra) deixam de chegar ao shell e ao prompt do Claude, porque o atalho do cockpit é capturado antes. Ctrl+← / Ctrl+→ continuam pulando palavra no PowerShell. Os padrões de fábrica não mudam (`Ctrl+Tab` / `Ctrl+Shift+Tab`).

## Contratos novos (orientação, nomes finais do builder)

- `src/shared/ipc.ts`: tipos `GraphStatus`, `AgentToolsPatch`, `PullRequestSummary`, `PullRequestDetail`, `PrComment`, `PrReviewThread`; canais para status do grafo, instalar/reindexar, listar e aplicar o patch dos agentes, listar PRs e buscar detalhe.
- `src/main/codegraph.ts`: detecção, `init`/`index`, exclude local, arquivo MCP, status por projeto.
- `src/main/agentTools.ts`: varredura e patch da linha `tools:`.
- `src/main/github.ts`: remote → `owner/repo`, token (GCM → safeStorage), consulta GraphQL, normalização.
- Renderer: `PullRequestsPanel.tsx`, item na barra lateral do `ProjectView`, estado do grafo no `statusbar` do `App.tsx`, seção Grafo + token do GitHub nas configurações.

## Testes esperados

- Unitários: normalização do remote (https, ssh, com token embutido, fora do GitHub); patch da linha `tools:` (lista inline, lista YAML, já contém, sem `tools:`, formato estranho); montagem do prompt de PR; inclusão do `--mcp-config` em `claudeArgs()` conforme o status; `eventToCombo`/`isValidCombo`/`sanitizeShortcuts` com setas e teclas de navegação (incluindo config salva com `Alt+Right` sobrevivendo ao reload); máquina de estados do "Finalizar sessão" (Stop fecha; approval suspende; input do usuário cancela; Cancelar no toast).
- Manual (Parte 3/4): configurar Alt+→ / Alt+← e navegar entre abas; finalizar uma sessão real e ver a aba fechar só depois do registro; finalizar e responder a um pedido de aprovação no meio.
- Manual: projeto sem `codegraph`; instalação; primeiro índice; sessão com o MCP ativo (`/mcp` lista `codegraph`); repo sem remote; repo com PRs e threads resolvidas/desatualizadas; envio de dois comentários para uma sessão existente.

## Versão

Funcionalidades novas e uma correção, sem quebra de compatibilidade: **1.1.1 → 1.2.0**.

## Decisões tomadas sem consulta (revisar)

- Credencial do GitHub sempre pela conta global do GCM, ignorando a config local do repo (fluxo de agentes).
- Backups do "Liberar nos agentes" em `userData`, com ação de desfazer.
- Uma consulta leve da lista de PRs ao abrir o projeto, para o badge.
- Reindexar não força o lock do CodeGraph.
- Interface do grafo mínima: rodapé com status, instalar e reindexar.
- Finalizar sessão: toast de 5 s com Cancelar antes de fechar; aprovação pendente suspende; digitar na sessão cancela o fechamento.
- Mensagem padrão de finalização genérica até Bruno colar a dele nas configurações.

## Decisões deixadas ao builder

- Nomes finais de tipos, canais e componentes.
- Limites de paginação e intervalo exato da atualização automática.
- Aviso (ou não) para sessões abertas antes de o índice ficar pronto.
- Detalhes visuais dentro do sistema visual existente.
