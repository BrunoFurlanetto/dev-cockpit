# Criar repositório no GitHub

Status: em planejamento (2026-12-17).

## Intenção

Começar um projeto novo já com repositório no GitHub, sem sair do cockpit nem abrir o site.

## Comportamento

- Botão `+ novo` no topo da Home, ao lado de `+ clonar`, e ação na paleta. Abre um diálogo com dois campos: nome e público/privado (padrão privado).
- O nome é validado enquanto se digita: só `A-Z a-z 0-9 . _ -`, até 100 caracteres, sem começar com ponto. O diálogo mostra a pasta de destino, como no clone.
- O repositório é criado na conta do usuário autenticado, com um README inicial, e em seguida é clonado na pasta de projetos pelo fluxo de clone que já existe: progresso, cancelamento e abertura numa aba no fim.
- Se já existir uma pasta local com o mesmo nome, nada é criado no GitHub e aparece um aviso.

## Critérios de aceitação

| # | Dado / Quando / Então | Como verificar |
|---|---|---|
| 1 | Dado um nome válido e login no GCM, quando clico em Criar, então o repositório aparece na minha conta com README e o projeto abre numa aba | App rodando + `github.com/<eu>/<nome>` |
| 2 | Dado "privado" marcado, então o repositório nasce privado | Página do repositório mostra Private |
| 3 | Dado um nome que já existe na conta, então aparece "já existe um repositório com esse nome" e nada é criado nem clonado | Tentar criar `dev-cockpit` |
| 4 | Dado que já existe uma pasta local com o nome, então a criação é recusada antes de chamar a API | Teste unitário + app |
| 5 | Dado um nome inválido (`a b`, `.x`, 101 caracteres), então Criar fica desabilitado e o main também recusa | `tests/createRepo.test.ts` |
| 6 | Dado um token sem permissão de criar repositório, então aparece uma mensagem que explica o escopo (`repo`/`public_repo`) | Teste do mapeamento 401/403 |
| 7 | Dado que a criação funcionou mas o clone falhou, então aparece o link do repositório criado e "clonar de novo", sem apagar nada no GitHub | Teste do fluxo com clone simulado falhando |

## Edge cases

| Cenário | Comportamento |
|---|---|
| Sem credencial nenhuma (GCM vazio, sem token manual) | Mensagem pedindo login no GCM ou token nas configurações |
| Sem rede / 5xx | Mensagem de rede; nada é criado |
| 422 por spam/limite | Mostra a mensagem do GitHub |
| Clone logo após criar ainda não acha o repositório | Uma nova tentativa após ~2 s; se falhar de novo, cai no critério 7 |
| Já há um clone em andamento | Botão Criar desabilitado |

## Integração

`POST https://api.github.com/user/repos` com `{ name, private, auto_init: true }`. O clone usa o `name` e o `owner.login` da resposta (o GitHub pode normalizar o nome). Token via `withTokenFallback([credentialToken, manualToken])`. Token clássico/OAuth precisa de `public_repo` ou `repo` (privado só com `repo`).

## Fora do escopo

Organizações, descrição, `.gitignore`, licença, publicar projeto local sem remote, apagar o repositório se o clone falhar, outros serviços além do GitHub.

## Decisões

- **Criar remoto e depois clonar**, em vez de `git init` local + push: reaproveita `cloneRepo` inteiro (temporário, progresso, cancelamento, abrir aba) e não deixa repositório local sem remote. Descartado: init local + push, que precisaria de commit inicial, identidade git e push autenticado.
- **Nunca apagar o repositório remoto em caso de falha**: apagar é irreversível e pede o escopo `delete_repo`; o usuário recebe o link e decide.
- **Só a conta do usuário**: dispensa listar organizações e o escopo `read:org`.
