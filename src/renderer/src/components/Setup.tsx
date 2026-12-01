import { useState } from 'react'
import type { AppConfig } from '@shared/ipc'

const ACCENTS = ['#5EE1F0', '#8B9CFF', '#4ADE80', '#F5B547']

interface Props {
  initial: AppConfig | null
  onSaved: (cfg: AppConfig) => void
  onCancel?: () => void
}

export function Setup({ initial, onSaved, onCancel }: Props): React.JSX.Element {
  const firstRun = !initial
  const [projectsDir, setProjectsDir] = useState(initial?.projectsDir ?? '')
  const [vaultDir, setVaultDir] = useState(initial?.vaultDir ?? '')
  const [claudeCommand, setClaudeCommand] = useState(initial?.claudeCommand ?? 'claude')
  const [accent, setAccent] = useState(initial?.accent ?? ACCENTS[0])
  const [notifications, setNotifications] = useState(initial?.notifications ?? false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const pick = async (title: string, current: string, set: (v: string) => void): Promise<void> => {
    const dir = await window.cockpit.dialog.pickFolder(title, current || undefined)
    if (dir) set(dir)
  }

  const save = async (): Promise<void> => {
    if (!projectsDir.trim()) {
      setError('Escolha a pasta de projetos.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const cfg = await window.cockpit.config.set({ projectsDir, vaultDir, claudeCommand, accent, notifications })
      onSaved(cfg)
    } catch {
      setError('Não foi possível salvar a configuração.')
      setSaving(false)
    }
  }

  return (
    <div className="setup">
      <form
        className="setup-card"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="setup-head">
          <span className="label" style={{ color: 'var(--accent)' }}>
            {firstRun ? 'Primeira execução' : 'Configurações'}
          </span>
          <h1>{firstRun ? 'Configurar o cockpit' : 'Configurações'}</h1>
          <p>
            {firstRun
              ? 'Aponte onde ficam seus projetos e o vault do Obsidian. Dá para mudar tudo depois.'
              : 'Pastas, comando do Claude Code e cor de acento.'}
          </p>
        </div>

        <div className="setup-body">
          <div className="field">
            <span className="label">Pasta de projetos</span>
            <div className="field-row">
              <input
                className="input"
                value={projectsDir}
                onChange={(e) => setProjectsDir(e.target.value)}
                placeholder="C:\Users\…\Projetos"
                aria-label="Pasta de projetos"
                spellCheck={false}
              />
              <button type="button" className="btn" onClick={() => pick('Pasta de projetos', projectsDir, setProjectsDir)}>
                escolher…
              </button>
            </div>
            <span className="field-hint">Cada subpasta vira um projeto na home.</span>
          </div>

          <div className="field">
            <span className="label">Pasta do vault do Obsidian</span>
            <div className="field-row">
              <input
                className="input"
                value={vaultDir}
                onChange={(e) => setVaultDir(e.target.value)}
                placeholder="C:\Users\…\Vault"
                aria-label="Pasta do vault do Obsidian"
                spellCheck={false}
              />
              <button type="button" className="btn" onClick={() => pick('Pasta do vault do Obsidian', vaultDir, setVaultDir)}>
                escolher…
              </button>
            </div>
            <span className="field-hint">Usado a partir da etapa do Vault. Opcional por enquanto.</span>
          </div>

          <div className="field">
            <span className="label">Comando do Claude Code</span>
            <input
              className="input"
              value={claudeCommand}
              onChange={(e) => setClaudeCommand(e.target.value)}
              placeholder="claude"
              aria-label="Comando do Claude Code"
              spellCheck={false}
            />
            <span className="field-hint">Executado no PowerShell, na pasta do projeto, ao abrir uma sessão do Claude.</span>
          </div>

          <label className="check-row">
            <input type="checkbox" checked={notifications} onChange={(e) => setNotifications(e.target.checked)} />
            <span>
              Notificação do Windows quando o Claude esperar você
              <span className="field-hint"> · só quando a janela estiver fora de foco ou a sessão for de outro projeto</span>
            </span>
          </label>

          <div className="field">
            <span className="label">Acento</span>
            <div className="accent-row" role="radiogroup" aria-label="Cor de acento">
              {ACCENTS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={accent === c}
                  aria-label={c}
                  className={`swatch ${accent === c ? 'selected' : ''}`}
                  style={{ background: c }}
                  onClick={() => setAccent(c)}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="setup-foot">
          {error && <span className="form-error">{error}</span>}
          {onCancel && (
            <button type="button" className="btn" onClick={onCancel}>
              cancelar
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={saving || !projectsDir.trim()}>
            {firstRun ? 'Começar' : 'Salvar'}
          </button>
        </div>
      </form>
    </div>
  )
}
