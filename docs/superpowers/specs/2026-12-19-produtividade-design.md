# Produtividade (1.9.0)

Status: implementado (2026-12-19). Escopo aprovado por Bruno na conversa ("gostei de todos, implemente todas").

## Intenção

Proteger blocos de foco, capturar ideias sem trocar de contexto e mostrar para onde foi o dia, usando os dados que o cockpit já tem (to-do, tempo por projeto, sessões do Claude, git).

## Comportamento

1. **Pomodoro** — na barra superior. Foco, pausa curta e pausa longa a cada N focos, tudo configurável. Pode ser ligado a uma tarefa (painel To-do, Meu dia ou o próprio menu). A pausa começa sozinha; o próximo foco espera um clique. Conta em tempo de relógio no processo main, separado do tempo por projeto.
2. **Modo foco** — durante o foco, "Claude terminou" fica guardado e sai numa notificação só no fim (ou ao pausar/encerrar). Pedido de aprovação passa sempre. Sessão que já não espera você sai da lista.
3. **Captura rápida** — atalho global do Windows (padrão `Ctrl+Alt+N`) abre uma janela pequena: texto, projeto, Enter. Sugere o último projeto ativo.
4. **Onde parei** — ao fechar um projeto, o diálogo de confirmação ganha um campo opcional. A nota aparece no topo do projeto até ser dispensada. Também pela paleta.
5. **Meu dia** — aba fixa com pendências de todos os projetos, números do dia e resumo.
6. **Relatório de tempo** — semana ou mês, barras por dia, tabela por projeto e exportação CSV.
7. **Resumo do dia** — tempo, pomodoros, tarefas concluídas e commits em Markdown; copiar ou salvar no vault.

## Critérios de aceitação

| # | Dado / Quando / Então | Como verificar |
|---|---|---|
| 1 | Dado um foco em andamento, quando o prazo chega, então o pomodoro é registrado e a pausa começa | `tests/pomodoro.test.ts` + app |
| 2 | Dado o N-ésimo foco, então a pausa é a longa e o ciclo zera depois dela | teste |
| 3 | Dado que o PC dormiu e acordou mais de 2 min depois do prazo, então o foco não conta | teste |
| 4 | Dado modo foco, quando o Claude termina, então nada aparece até o fim; aprovação aparece na hora | `tests/focusGate.test.ts` |
| 5 | Dado texto na captura, quando Enter, então a tarefa aparece no to-do do projeto mesmo com o painel aberto | app |
| 6 | Dado atalho global em uso por outro programa, então as Configurações avisam | app |
| 7 | Dada uma tarefa concluída e depois apagada, então ela continua no resumo do dia | `tests/todoLog.test.ts` |
| 8 | Dado um resumo já salvo e editado no Obsidian, quando salvo de novo, então só o bloco do cockpit muda | `tests/dailySummary.test.ts` |
| 9 | Dado o CSV, então abre no Excel em português (`;`, vírgula decimal, BOM) e nomes não viram fórmula | `tests/report.test.ts` |

## Decisões

- **Contagem no main com prazo absoluto** (`endsAt`), não decremento no renderer: sobrevive a janela minimizada e a reinício do app. Descartado: timer no renderer, sujeito a throttling.
- **Pomodoros num registro próprio**, não dentro de `TodoItem`: o painel To-do grava a lista inteira e poderia apagar contagens feitas por fora.
- **Mudanças de fora do painel são operações** (`todos:add`, `todos:toggle`) seguidas de aviso `todos:changed`; o painel recarrega só nesses casos, para não brigar com a própria edição.
- **Commits das branches locais, sem filtrar autor**: os agentes commitam com identidade própria. Autor diferente do `user.email` aparece ao lado do commit.
- **Resumo entre marcadores** no arquivo do vault: nunca sobrescreve o que foi escrito à mão.
- **Barras do relatório numa cor só**, com o detalhe por projeto no hover e na tabela: dezenas de projetos não cabem em cores distinguíveis.
- **Atalho global exige dois modificadores** (ou modificador + F1–F12): um `Ctrl+C` global travaria o resto do Windows.

## Fora do escopo

Bloqueio de sites, hábitos, gamificação, metas, sincronização, prazos e prioridades nas tarefas.
