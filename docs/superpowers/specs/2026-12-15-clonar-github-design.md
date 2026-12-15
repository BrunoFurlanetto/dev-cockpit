# Clonar projeto do GitHub

Status: aprovado em 2026-12-15.

## Intenção

Trazer um projeto do GitHub para o cockpit informando só o link, sem sair do app nem usar terminal.

## Comportamento

- Botão `+ clonar` no topo da Home (e ação na paleta) abre um diálogo com um único campo: o link.
- Aceita HTTPS, SSH e links de páginas internas do repositório (`/tree/main`, `/pull/12`). Clona sempre por HTTPS, na branch padrão. Credenciais embutidas no link são descartadas.
- Destino: pasta de projetos configurada, com o nome do repositório. Pasta já existente gera aviso; nunca sobrescreve.
- Repositório privado usa o login do Git Credential Manager; sem login, o próprio GCM abre a janela dele.
- Mostra o progresso e permite cancelar.
- Ao terminar, atualiza a lista e abre o projeto numa aba.
- Erro ou cancelamento não deixa pasta pela metade.

## Fora do escopo

Instalar dependências, escolher branch ou pasta, submódulos, outros serviços além do GitHub, listar repositórios da conta.

## Abordagens

1. **`git clone` em segundo plano no processo main (escolhida).** Mesmo padrão das outras operações de git; dá progresso e cancelamento.
2. Clonar numa aba de terminal: toda aba exige um projeto que já existe.
3. `gh` ou download pela API: dependência nova, ou perda do histórico git.

## Decisões de construção

- O clone acontece em `.cockpit-clone-<id>` dentro da pasta de projetos e só é renomeado no fim: pastas com ponto não aparecem na Home, então um clone incompleto nunca vira projeto.
- Um clone por vez.
- Repositórios cujo nome começa com ponto (`.github`) são recusados com aviso, porque a Home os esconderia.
- Temporários com mais de um dia (app encerrado no meio) são apagados no clone seguinte.
