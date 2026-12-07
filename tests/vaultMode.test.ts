import { describe, expect, it } from 'vitest'
import { initialVaultMode } from '../src/shared/vaultMode'

describe('initialVaultMode', () => {
  it('usa o modo salvo', () => {
    expect(initialVaultMode('project', 'C:/Vault')).toBe('project')
    expect(initialVaultMode('vault', '')).toBe('vault')
  })

  it('sem modo salvo: Vault se a pasta do vault está configurada, senão Projeto', () => {
    expect(initialVaultMode(undefined, 'C:/Vault')).toBe('vault')
    expect(initialVaultMode(undefined, '')).toBe('project')
    expect(initialVaultMode(undefined, '   ')).toBe('project')
  })
})
