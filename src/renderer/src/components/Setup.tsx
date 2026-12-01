import { useEffect, useState } from 'react'
import type { AppConfig, ExtensionStatus } from '@shared/ipc'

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
  const [cdpEnabled, setCdpEnabled] = useState(initial?.cdpEnabled ?? false)
  const [cdpPort, setCdpPort] = useState(String(initial?.cdpPort ?? 9333))
  const [extensions, setExtensions] = useState<string[]>(initial?.extensions ?? [])
  const [extStatus, setExtStatus] = useState<ExtensionStatus[]>([])
  const [cdpNow, setCdpNow] = useState<{ enabled: boolean; port: number } | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (firstRun) return
    void window.cockpit.browser.extensions().then(setExtStatus)
    void window.cockpit.browser.cdpInfo().then(setCdpNow)
  }, [firstRun])

  const port = Number(cdpPort) || 9333
  const mcpSnippet = JSON.stringify(
    { mcpServers: { playwright: { command: 'npx', args: ['@playwright/mcp@latest', '--cdp-endpoint', `http://127.0.0.1:${port}`] } } },
    null,
    2
  )
  const restartNeeded = !!cdpNow && (cdpNow.enabled !== cdpEnabled || (cdpEnabled && cdpNow.port !== port))
  const extensionsChanged = JSON.stringify(extensions) !== JSON.stringify(initial?.extensions ?? [])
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
      const cfg = await window.cockpit.config.set({ projectsDir, vaultDir, claudeCommand, accent, notifications, cdpEnabled, cdpPort: port, extensions })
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

          {!firstRun && (
            <div className="field">
              <span className="label">Navegador · controle pelo Claude Code</span>
              <label className="check-row">
                <input type="checkbox" checked={cdpEnabled} onChange={(e) => setCdpEnabled(e.target.checked)} />
                <span>
                  Expor a janela do navegador via Chrome DevTools Protocol na porta
                  <input
                    className="input inline-port"
                    value={cdpPort}
                    onChange={(e) => setCdpPort(e.target.value.replace(/\D/g, '').slice(0, 5))}
                    aria-label="Porta CDP"
                    disabled={!cdpEnabled}
                  />
                  (só 127.0.0.1)
                </span>
              </label>
              <span className="field-hint warn-hint">
                Atenção: o CDP expõe todas as janelas do cockpit, inclusive esta. Um cliente conectado (como o Playwright MCP) consegue ler e
                clicar na interface do cockpit, não só nas abas do navegador.
              </span>
              {restartNeeded && <span className="field-hint">Reinicie o cockpit para aplicar a mudança do CDP.</span>}
              {cdpEnabled && (
                <div className="snippet">
                  <span className="field-hint">Configuração do Playwright MCP para o Claude Code usar esta janela:</span>
                  <pre>{mcpSnippet}</pre>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      void navigator.clipboard.writeText(mcpSnippet)
                      setCopied(true)
                      setTimeout(() => setCopied(false), 2000)
                    }}
                  >
                    {copied ? 'copiado' : 'copiar'}
                  </button>
                </div>
              )}
            </div>
          )}

          {!firstRun && (
            <div className="field">
              <span className="label">Navegador · extensões do Chrome</span>
              <span className="field-hint">Pastas de extensões descompactadas (com manifest.json). Carregadas ao iniciar o cockpit.</span>
              {extensions.map((p) => {
                const st = extStatus.find((s) => s.path === p)
                return (
                  <div key={p} className="ext-row">
                    <span className="ext-path" title={p}>
                      {p}
                    </span>
                    <span className={`ext-status ${st ? (st.ok ? 'ok' : 'fail') : ''}`} title={st?.error ?? undefined}>
                      {st ? (st.ok ? `carregada: ${st.name}` : `falhou: ${st.error}`) : 'carrega ao reiniciar'}
                    </span>
                    <button type="button" className="icon-btn" aria-label={`Remover ${p}`} onClick={() => setExtensions(extensions.filter((x) => x !== p))}>
                      ×
                    </button>
                  </div>
                )
              })}
              <div>
                <button
                  type="button"
                  className="btn"
                  onClick={async () => {
                    const dir = await window.cockpit.dialog.pickFolder('Pasta da extensão (com manifest.json)')
                    if (dir && !extensions.includes(dir)) setExtensions([...extensions, dir])
                  }}
                >
                  adicionar extensão…
                </button>
              </div>
              {extensionsChanged && <span className="field-hint">As extensões são carregadas ao reiniciar o cockpit.</span>}
            </div>
          )}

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
