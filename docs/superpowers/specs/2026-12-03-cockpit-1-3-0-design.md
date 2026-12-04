# Dev Cockpit 1.3.0 — Obsidian garantido antes do Claude

## Intenção

Uma dor do uso diário de Bruno:

**O MCP do Obsidian falha ao abrir sessões.** O MCP `obsidian` é um servidor SSE (`http://localhost:22360/sse`) servido por um plugin de dentro do Obsidian: só existe com o Obsidian aberto. O Claude Code conecta os MCPs uma vez, ao iniciar a sessão. Se o Obsidian ainda não subiu, a sessão fica sem as ferramentas do vault (que o protocolo de abertura/fechamento de sessão e todos os agentes usam) até Bruno reconectar à mão com `/mcp`.

Mais algumas correções pequenas que ficaram pendentes da revisão da 1.2.0 (Parte 2).

A correção do botão "Finalizar sessão" que estava prevista aqui já saiu na **1.2.1**.

## Objetivos

- Ao abrir o cockpit e antes de cada sessão nova do Claude, o MCP do Obsidian já está de pé — o cockpit abre o Obsidian se precisar — para a sessão nascer com as ferramentas do vault.
- Rodapé mostra se o MCP do vault está conectado.

## Não objetivos

- Visualizar o grafo do codebase (ver "Fora desta versão").
- Reconectar MCP de sessão já aberta: o Claude Code não expõe isso ao cockpit; continua sendo `/mcp`.
- Trocar o MCP do Obsidian por um que leia os arquivos direto: mudaria os nomes das ferramentas (`mcp__obsidian__*`) que estão nos `tools:` de todos os agentes e nas skills.
- Gerenciar o Obsidian além de abri-lo (fechar, trocar de vault, configurar plugin).

## Anti-objetivos (falha mesmo que funcione)

- Abrir sessão do Claude **travar** esperando o Obsidian. A espera é limitada; depois a sessão abre mesmo assim, com aviso.
- Alterar `~/.claude.json`, `~/.claude/` ou a configuração do Obsidian. O cockpit só **lê** o `~/.claude.json`.

## Restrições (herdadas, valem para tudo)

- Electron + electron-vite + React + TS. Windows primeiro.
- Servidores locais só em `127.0.0.1`.
- IPC recebe só `projectId`; o main resolve a pasta (`resolveProjectPath`), como em `graph:*` e `pr:*`.
- Falha do CodeGraph ou do Obsidian nunca impede abrir sessão.
- Nunca rodar `codegraph install`, `unlock`, nem definir `CODEGRAPH_NO_DAEMON`.
- Testes com Vitest no que for lógica pura.

---

## Fora desta versão — viewer do grafo

O viewer web do CodeGraph (`codegraph ui`) está documentado, mas **não existe em nenhuma versão publicada** (verificado em 2026-12-03: a mais nova no npm é a 1.6.7, e nela `codegraph ui` responde `'codegraph ui' is not in this release yet`). Sem ele não há o que mostrar, nem embutido no cockpit nem no navegador. Bruno decidiu tirar o viewer da 1.3.0. Quando o CodeGraph lançar o `ui`, o desenho preferido é uma **tela "Grafo" no projeto** (como Revisão do git e PRs), feito a partir da interface real.

---

## Parte 1 — Obsidian garantido antes do Claude

### Abordagens consideradas

| Abordagem | Troca | Decisão |
|---|---|---|
| **Cockpit checa a porta, abre o Obsidian e espera antes de abrir a sessão** | Resolve na origem; espera limitada na abertura da sessão. | **Escolhida por Bruno.** |
| Só indicador + botão "abrir Obsidian" | Simples; continua dependendo de lembrar. | Vira parte da escolhida. |
| MCP alternativo que lê os arquivos do vault | Independe do app; quebra os nomes de ferramentas dos agentes. | Descartada. |

### Descobrir o endereço

- Ler (só leitura) `~/.claude.json`: servidor `obsidian` em `mcpServers` (escopo de usuário) e, se houver, em `projects[<pasta do projeto>].mcpServers` (escopo de projeto, que tem precedência para aquele projeto).
- Aceitar `type` `sse` ou `http` com `url` `http(s)://localhost|127.0.0.1:<porta>/…`. Qualquer outra coisa (sem servidor `obsidian`, URL remota, stdio) → a feature fica **desligada** para aquele projeto (sem espera, sem indicador de erro).
- Reler o arquivo a cada checagem (é barato) ou observar mudanças — decisão do builder.

### Checar e abrir

- **Checagem**: conexão TCP em `127.0.0.1:<porta>` com timeout curto (~500 ms). Porta aberta = conectado. (Não precisa falar SSE.)
- **Abrir o Obsidian**: `shell.openExternal('obsidian://open?vault=' + encodeURIComponent(<nome do vault>))`, com o nome = nome da pasta de `config.vaultDir`. Sem `vaultDir` configurado → `obsidian://open` sem vault (abre o último).
  - Só abre se a configuração **"Abrir o Obsidian automaticamente"** estiver ligada (nova, em Configurações › Geral, padrão ligada).
  - Não abrir de novo enquanto já está esperando (uma tentativa por ciclo de espera).
- **Quando**:
  1. Ao iniciar o cockpit (sem bloquear a janela).
  2. No momento em que o terminal de uma sessão do Claude vai nascer (`pty:create` do tipo `claude`): sessão nova e o clique em "continuar conversa" / "nova conversa" das abas restauradas. As abas restauradas **continuam** sem iniciar sozinhas (fluxo `pending` atual inalterado); a espera vem **depois** do clique. Shells e comandos não esperam. *(Decisão minha, a partir da revisão.)*

### Espera na abertura da sessão

- Se a porta está fechada: a aba do Claude mostra **"aguardando Obsidian…"** (no lugar do terminal, como o estado `pending` atual) com botão **"abrir sem o vault"**.
- Espera até **20 s** checando a porta a cada ~500 ms. Abriu → cria o pty normalmente.
- Estourou o prazo ou o usuário clicou "abrir sem o vault" → cria o pty mesmo assim e mostra toast "Sessão aberta sem o MCP do Obsidian — use /mcp depois de abrir o Obsidian".
- Se duas abas pedirem ao mesmo tempo, compartilham a mesma espera (uma checagem/abertura em andamento, não uma por aba).
- Decisão do builder: se a espera fica no renderer (antes de chamar `pty:create`) ou no main. Exigência: a UI nunca congela e o estado é visível na aba.

### Indicador

- Rodapé (`statusbar` do `App.tsx`), ao lado do grafo: **"vault MCP ● conectado"** / **"vault MCP ○ desligado · abrir Obsidian"**. Some se a feature estiver desligada (sem servidor `obsidian` configurado).
- Atualização: checagem periódica leve (ex.: 10 s) só com a janela em foco, mais a cada abertura de sessão.

### IPC

- `obsidian:status(projectId?)` → `{ configured: boolean; connected: boolean; port?: number }`.
- `obsidian:open()` → abre o Obsidian (ignora a configuração automática; é ação do usuário).
- `obsidian:waitReady(projectId, timeoutMs)` → `{ connected: boolean }` (abre o Obsidian se a configuração automática estiver ligada).

---

## Parte 2 — Correções pendentes da 1.2.0 (escolha minha; Bruno pode cortar)

Incluí as que aparecem no uso diário; as demais seguem adiadas.

1. **Boot não espera o CodeGraph**: `initCodegraph` grava o JSON e dispara `codegraph --version` sem bloquear a criação da janela (hoje pode atrasar até 10 s).
2. **`psQuote` com aspas tipográficas**: duplicar também `‘ ’ ‚ ‛` (U+2018–U+201B), que o PowerShell trata como apóstrofo. Testes com barras invertidas reais (`String.raw`).
3. **Painel de PRs**:
   - podar a seleção ao atualizar (itens que sumiram não contam no "N selecionados");
   - zerar/ocultar o badge quando a consulta falha;
   - lista com mais de 50 PRs abertos mostra "há mais no GitHub" (usar `pageInfo.hasNextPage`).
4. **Worktree/submódulo**: quando `.git` é arquivo, resolver o diretório git real (`git rev-parse --git-common-dir` ou ler o `gitdir:`) para o `info/exclude`; se falhar, seguir sem o exclude (o `init` já grava `.codegraph/.gitignore`) em vez de marcar o grafo com erro.

Seguem adiadas: rate limit secundário classificado como falta de acesso, `GIT_ASKPASS` herdado, "desfazer" dos agentes sobrescrever edições posteriores, duas sessões fechando ao mesmo tempo.

---

## Testes esperados

- Unitários (lógica pura):
  - leitura do `~/.claude.json`: escopo de usuário, escopo de projeto com precedência, URL remota/stdio/ausente → desligado, JSON inválido → desligado;
  - checagem de porta com espera: abre no meio, estoura prazo, cancelamento por "abrir sem o vault";
  - montagem do link `obsidian://` (nome com espaço e acento);
  - `psQuote` com aspas tipográficas; poda da seleção de PRs; `hasNextPage` na lista; caminho do git em worktree.
- Manual (Bruno):
  - abrir o cockpit com o Obsidian fechado → Obsidian abre e o rodapé fica "conectado"; sessão nova tem `/mcp` com `obsidian` conectado;
  - Obsidian fechado e configuração automática desligada → aba espera 20 s e abre com o aviso; "abrir sem o vault" funciona;
  - abrir o cockpit com o CodeGraph instalado → janela aparece sem esperar a checagem do CodeGraph;
  - projeto em worktree → grafo indexa sem erro.

## Decisões que ficam com o builder

- Onde fica a espera do Obsidian (renderer ou main) e como várias abas a compartilham.
- Releitura vs observação do `~/.claude.json`.
- Intervalos exatos de polling da porta.

## Versão

**1.3.0**. O workflow de release publica no merge.
