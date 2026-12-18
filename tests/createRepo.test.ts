import { validateRepoName } from '../src/shared/repoName'
import { createRepoErrorMessage } from '../src/main/githubCore'

test.each(['meu-projeto', 'a', 'A.b_c-1', 'x'.repeat(100), 'site.github.io'])('nome válido: %s', (name) => {
  expect(validateRepoName(name)).toBeNull()
})

test.each([
  ['', 'Informe o nome do repositório.'],
  ['   ', 'Informe o nome do repositório.'],
  ['x'.repeat(101), 'O nome pode ter no máximo 100 caracteres.'],
  ['a b', 'Use só letras, números, ponto, hífen e sublinhado.'],
  ['ação', 'Use só letras, números, ponto, hífen e sublinhado.'],
  ['a/b', 'Use só letras, números, ponto, hífen e sublinhado.'],
  [' meu', 'Use só letras, números, ponto, hífen e sublinhado.'],
  ['.github', 'Nomes iniciados por ponto não aparecem no cockpit.'],
  ['..', 'Nomes iniciados por ponto não aparecem no cockpit.']
])('nome inválido: %j', (name, message) => {
  expect(validateRepoName(name)).toBe(message)
})

describe('createRepoErrorMessage', () => {
  test('422 de nome já existente', () => {
    const body = {
      message: 'Repository creation failed.',
      errors: [{ resource: 'Repository', code: 'custom', field: 'name', message: 'name already exists on this account' }]
    }
    expect(createRepoErrorMessage(422, body)).toBe('Já existe um repositório com esse nome na sua conta.')
  })

  test('422 com outro erro mostra a mensagem do GitHub', () => {
    const body = { message: 'Repository creation failed.', errors: [{ message: 'name is too long' }] }
    expect(createRepoErrorMessage(422, body)).toBe('O GitHub recusou a criação: name is too long')
  })

  test('422 sem lista de erros usa a mensagem principal', () => {
    expect(createRepoErrorMessage(422, { message: 'Validation Failed' })).toBe('O GitHub recusou a criação: Validation Failed')
  })

  test('401 pede novo login', () => {
    expect(createRepoErrorMessage(401, {})).toBe('Credencial do GitHub inválida ou expirada. Entre de novo pelo Git Credential Manager ou troque o token.')
  })

  test.each([403, 404])('%i explica o escopo necessário', (status) => {
    expect(createRepoErrorMessage(status, {})).toBe(
      'A credencial do GitHub não pode criar repositórios. O token precisa do escopo "repo" (ou "public_repo" para repositórios públicos).'
    )
  })

  test('5xx e corpo estranho viram mensagem genérica com o status', () => {
    expect(createRepoErrorMessage(502, null)).toBe('O GitHub respondeu 502 ao criar o repositório.')
    expect(createRepoErrorMessage(400, 'oops')).toBe('O GitHub respondeu 400 ao criar o repositório.')
  })
})
