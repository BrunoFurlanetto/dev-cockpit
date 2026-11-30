# Dev Cockpit — especificação

App desktop (Windows) que funciona como um ambiente de desenvolvimento dedicado: terminal com Claude Code, painel do Docker, visualização do vault do Obsidian, janela de navegador própria e uma home com todos os projetos.

Mockups de referência: pasta `mockups/` (fonte HTML de cada tela) e o canvas online <https://claude.ai/artifact/QhRuCn964yLqaBuWaE7LRW>. Os arquivos `.dc.html` são fontes de um editor de design: ignore `support.js`, `<x-dc>`, `<sc-for>` e o bloco `DCLogic`. Use o markup e os estilos inline como referência exata de layout, cores, tamanhos e textos.

---

## Como trabalhar

- Construa **uma etapa por vez**, na ordem abaixo. Ao fim de cada etapa o app deve abrir e funcionar.
- Antes de começar uma etapa, apresente um plano curto e espere aprovação.
- Interface em **português (pt-BR)**.
- Não adicione telemetria nem dependências de serviços externos.

## Stack

- **Electron** + **electron-vite** + **React** + **TypeScript**
- Terminal: **xterm.js** (+ addons fit, web-links, search) e **node-pty** (prefira `@lydell/node-pty`, que tem binários prontos para Windows)
- Docker: **dockerode** falando com `//./pipe/docker_engine`
- Vault: **remark/unified** (ou markdown-it) para renderizar, **chokidar** para observar mudanças
- Persistência: **electron-store** (configuração, sessão, layouts, tempo)
- Empacotamento: **electron-builder** (instalador `.exe`)
- Processo principal faz todo acesso a disco, pty, Docker e git; o renderer só fala com ele via `contextBridge`/IPC tipado. `contextIsolation: true`, `nodeIntegration: false`.

## Primeira execução

Tela de configuração pedindo:
- **Pasta de projetos** (cada subpasta = um projeto)
- **Pasta do vault do Obsidian**
- Comando do Claude Code (padrão: `claude`)

Tudo editável depois em Configurações.

---

## Sistema visual

Escuro, limpo, "tech". Sem gradientes chamativos, sem emoji na interface.

| Token | Valor | Uso |
|---|---|---|
| `bg` | `#090D12` | fundo da janela (com grade de pontos `#16202A`, 1px a cada 22px) |
| `chrome` | `#0B1016` | barra superior, barra lateral, rodapé |
| `panel` | `#0C1218` | corpo dos painéis |
| `panel-header` | `#0F151C` | cabeçalho dos painéis |
| `raised` | `#131B24` | aba/botão ativo |
| `border` | `#1C2631` | bordas e divisórias |
| `border-strong` | `#26323F` | bordas de botões e campos |
| `text` | `#DCE6EE` | texto principal |
| `text-soft` | `#A8B6C2` / `#C5D2DC` | texto secundário |
| `muted` | `#8A9AA9` / `#6F8090` | rótulos |
| `faint` | `#56677A` | dicas |
| `accent` | `#5EE1F0` | acento único (configurável: `#8B9CFF`, `#4ADE80`, `#F5B547`) |
| `ok` | `#4ADE80` | rodando, sucesso, linhas adicionadas |
| `warn` | `#F5B547` | aguardando, em andamento |
| `error` | `#F87171` | erro, linhas removidas |

- Fontes: **Space Grotesk** (títulos, logo), **Inter** (interface), **JetBrains Mono** (terminal, rótulos, dados). Embutir as fontes no app (sem depender de rede).
- Rótulos de painel: JetBrains Mono 10px, peso 600, `letter-spacing: 0.16em`, maiúsculas, cor `muted`.
- Raios: painéis 12px, botões/campos 6–8px. Espaçamento entre painéis 14px.
- Aba ativa: fundo `raised`, borda `border-strong` e borda inferior na cor `accent`.
- Logo: `DEV//COCKPIT` (as barras na cor do acento) com ícone de prompt em quadrado de borda fina.
- Janela sem moldura nativa (frameless) com barra própria e botões minimizar/maximizar/fechar.

---

## Telas

### 1. Home de projetos (`mockups/Projects.dc.html`)
Aba fixa "Projetos" (ícone de grade), sempre a primeira à esquerda.
- Título, busca (Ctrl K foca), botão "+ novo projeto".
- Filtros: Todos, Recentes, Com Docker, Com nota no Vault, e etiquetas.
- Resumo **Esta semana**: total de horas e barra dividida por projeto.
- Seção **Fixados** (sempre no topo; fixar **não** abre o projeto automaticamente) e seção **Todos**.
- Card do projeto: iniciais, nome, descrição (primeira linha do README ou `package.json`/`pyproject`), tecnologias detectadas, branch do git, horas da semana, indicador de Docker (verde se algum container dele estiver rodando), indicador de nota no Vault, último acesso, alfinete para fixar/desafixar.
- Clique no card: abre o projeto numa **nova aba** (ou foca a aba se já estiver aberta).

### 2. Visão do projeto (`mockups/Main.dc.html`)
- **Barra superior**: logo, botão da home, abas dos projetos abertos, atalho "comandos Ctrl K", cronômetro do projeto ativo ("sgo · 1h24 hoje"), status do Docker Engine, relógio.
- **Barra lateral**: Terminal, Vault, Browser (abre a janela do navegador), Git (abre a revisão; badge com nº de arquivos alterados).
- **Terminal** (painel principal):
  - Abas de sessões: várias sessões do Claude e shells (PowerShell) por projeto, sempre com `cwd` na pasta do projeto.
  - Faixa **COMANDOS** com botões detectados no projeto (ver Etapa 4).
- **Vault** (painel direito superior): árvore de arquivos, busca, nota renderizada (títulos, tags, wikilinks clicáveis, checklists), botão "abrir no Obsidian" (`obsidian://open?vault=…&file=…`) e botão **Implementar com Claude**.
- **Docker** (painel direito inferior): containers **do projeto** (via label `com.docker.compose.project` ou `docker-compose.yml` da pasta), com status, imagem, porta, CPU, memória, ações iniciar/parar/reiniciar/logs, botão `compose up`, e últimas linhas de log ao vivo.
- **Rodapé**: branch, nº de arquivos alterados, versão do Docker Engine, vault ativo, "layout salvo: <projeto>".
- Painéis redimensionáveis e recolhíveis.

### 3. Janela do navegador (`mockups/Browser.dc.html`)
Janela **separada** do cockpit (pode ir para outro monitor).
- Abas, voltar/avançar/recarregar, barra de endereço (indica o container de origem quando for localhost), DevTools encaixado embaixo, botão "abrir no Chrome", botão "← cockpit".
- **Perfil isolado** (`session.fromPartition('persist:cockpit')`), com cookies e logins próprios.
- Rodapé indica quando o Claude Code está controlando o navegador.

### 4. Implementar com Claude (`mockups/Prompt.dc.html`)
Modal aberto a partir de uma nota do Vault.
- Prompt **gerado a partir da nota e totalmente editável antes do envio** (requisito principal).
- Escolhas: projeto, sessão (nova ou atual), modo (planejar antes / implementar direto).
- Opções: anexar a nota completa como contexto, marcar tarefas na nota ao concluir, abrir revisão do git no final.
- Ctrl+Enter envia. O prompt enviado fica salvo num histórico ligado à nota.

### 5. Revisão do git (`mockups/Review.dc.html`)
- Lista de arquivos alterados com caixa para incluir/excluir do commit; resultado dos últimos testes.
- Diff colorido (unificado e lado a lado), descartar arquivo.
- Commit com mensagem sugerida pelo Claude (editável), "Commit" e "Commit e push".
- Campo **Pedir ajuste** que envia texto à sessão do Claude do projeto.

### 6. Paleta de comandos (`mockups/Palette.dc.html`)
Ctrl K em qualquer lugar. Busca difusa única sobre comandos do projeto, projetos, notas do vault e ações do app. Prefixos: `@` projetos, `#` notas, `>` comandos. Mostra atalhos ao lado das ações.

---

## Etapas

### Etapa 1 — Base e terminal
- Projeto Electron + electron-vite + React + TS, janela frameless com o sistema visual.
- Configuração de primeira execução (pastas de projetos e vault).
- Home de projetos lendo a pasta de projetos (sem tempo nem Docker ainda).
- Abrir projeto em aba; terminal xterm + node-pty com abas de sessão; nova sessão do Claude roda o comando configurado no `cwd` do projeto.
- **Pronto quando:** abro o app, escolho um projeto e converso com o Claude Code no terminal.

### Etapa 2 — Sessão e organização
- Restaurar a sessão anterior ao abrir: abas de projeto, aba ativa, sessões de terminal (reabrir na mesma pasta; oferecer `claude --continue`), janela do navegador e posição. Aviso "Sessão restaurada · N abas…" com opção "começar do zero".
- Fixar projetos (só afeta a ordem da home).
- **Layout salvo por projeto**: tamanho/visibilidade dos painéis lembrados por projeto.
- **Tempo por projeto**: contar tempo com a aba do projeto ativa e a janela em foco (pausar após 5 min sem input); cronômetro no topo; resumo semanal na home.

### Etapa 3 — Docker
- Painel Docker filtrado por projeto, ações, logs ao vivo, `compose up/down`, status do engine na barra.
- Indicador de Docker nos cards da home.

### Etapa 4 — Comandos e paleta
- Detectar comandos: `manage.py` (runserver, test, migrate, makemigrations, shell), scripts do `package.json`, alvos do `Makefile`, `docker-compose.yml` (up/down). Permitir comandos personalizados por projeto (botão "+").
- Cada comando roda numa aba de terminal própria; botão mostra estado (rodando/parado).
- Quando um servidor de desenvolvimento começar a escutar numa porta, oferecer abrir a URL na janela do navegador.
- Paleta de comandos global (Ctrl K).

### Etapa 5 — Vault
- Árvore, busca, renderização de nota com wikilinks, tags e checklists; atualização ao vivo quando a nota mudar no Obsidian.
- Ligação nota ↔ projeto: notas que mencionam o nome do projeto, ou com `projeto: <nome>` no frontmatter.
- Botão "abrir no Obsidian".

### Etapa 6 — Implementar com Claude e aviso de espera
- Modal de prompt editável a partir da nota (tela 4), enviando o texto para uma sessão nova ou existente.
- Marcar tarefas da nota como concluídas quando o usuário confirmar/quando o Claude reportar (via instrução no prompt).
- **Aviso "Claude esperando você"**: detectar quando uma sessão termina de responder ou pede aprovação (usar hooks do Claude Code — `Stop`, `Notification` — configurados pelo cockpit para chamar um endpoint local/IPC; fallback: inatividade do pty). Mostrar ponto âmbar na aba do projeto e etiqueta AGUARDANDO na aba do terminal; notificação do Windows opcional.

### Etapa 7 — Revisão do git
- Tela de revisão (tela 5) usando `simple-git` ou o git CLI.
- Mensagem de commit sugerida: pedir à sessão do Claude do projeto ou gerar com `claude -p` em modo não interativo.
- "Pedir ajuste" escreve na sessão do Claude.

### Etapa 8 — Janela do navegador
- Janela separada com `WebContentsView`, abas, DevTools, perfil isolado, "abrir no Chrome".
- Expor a janela via Chrome DevTools Protocol (porta local, só `127.0.0.1`) para o Claude Code controlar com o Playwright MCP; indicador no rodapé quando estiver sendo controlada.
- Suporte a carregar extensões do Chrome (`session.loadExtension`). Testar a extensão do Dashlane; se não funcionar, tudo bem, sem alternativa.

### Etapa 9 — Acabamento
- Configurações (pastas, acento, atalhos, fonte do terminal).
- Atalhos: Ctrl K paleta, Ctrl Shift G revisão, Ctrl Shift B navegador, Ctrl Shift N nova sessão do Claude, Ctrl Tab alternar abas.
- Instalador com electron-builder e ícone.

---

## Segurança

- O cockpit nunca lê, guarda ou exibe senhas nem conteúdo de `.env` fora do terminal.
- A porta CDP do navegador e qualquer endpoint local escutam só em `127.0.0.1`.
- Ações destrutivas (descartar arquivo, `compose down -v`, apagar) pedem confirmação.
