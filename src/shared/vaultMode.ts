export type VaultMode = 'vault' | 'project'

/** Modo do painel Vault: o salvo no layout; sem ele, Vault se a pasta do vault está configurada, senão Projeto. */
export function initialVaultMode(saved: VaultMode | undefined, vaultDir: string): VaultMode {
  return saved ?? (vaultDir.trim() ? 'vault' : 'project')
}
