import { useCallback, useEffect, useState } from 'react'
import type { AgentToolsItem, AppConfig, ExtensionStatus } from '@shared/ipc'
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, SHORTCUT_LABELS, formatCombo, GLOBAL_ACTIONS, isValidFor, type ShortcutAction, type ShortcutMap } from '@shared/shortcuts'
import { sanitizePomodoroConfig, DEFAULT_POMODORO, type PomodoroConfig } from '@shared/pomodoro'
import { DEFAULT_DAILY_DIR } from '@shared/dailySummary'
import { eventToCombo, isModifierOnly, shortcutCapture } from '../shortcuts'
import { DEFAULT_FINALIZE_MESSAGE } from '@shared/finalize'
import { fontStack } from './TerminalPane'

const ACCENTS = ['#5EE1F0', '#8B9CFF', '#4ADE80', '#F5B547']

export type Section = 'geral' | 'terminal' | 'atalhos' | 'navegador' | 'notificacoes' | 'grafo' | 'github' | 'produtividade'
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'geral', label: 'Geral' },
  { id: 'terminal', label: 'Terminal' },
  { id: 'atalhos', label: 'Atalhos' },
  { id: 'produtividade', label: 'Produtividade' },
  { id: 'navegador', label: 'Navegador' },
  { id: 'grafo', label: 'Grafo' },
  { id: 'github', label: 'GitHub' },
  { id: 'notificacoes', label: 'Notificações' }
]

interface Props {
  initial: AppConfig | null
  onSaved: (cfg: AppConfig) => void
  onCancel?: () => void
  /** Projeto ativo (agentes do projeto entram na varredura do grafo). */
  activeProjectId?: string | null
  initialSection?: Section
}

/** "Liberar nos agentes": prévia, confirmação e desfazer. */
function AgentAccess({ projectId }: { projectId: string | null }): React.JSX.Element {
  const [items, setItems] = useState<AgentToolsItem[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const scan = useCallback(() => void window.cockpit.agents.scan(projectId).then(setItems), [projectId])
  useEffect(() => scan(), [scan])

  const patchable = (items ?? []).filter((i) => i.patch.kind === 'patch')
  const manual = (items ?? []).filter((i) => i.patch.kind === 'manual')
  const name = (p: string): string => p.split(/[\\/]/).pop() ?? p

  const apply = async (): Promise<void> => {
    const list = patchable.map((i) => `• ${name(i.path)} (${i.scope === 'user' ? 'usuário' : 'projeto'})`).join('\n')
    const question = `Acrescentar mcp__codegraph à linha tools: destes agentes?\n\n${list}\n\nSó essa linha muda. Um backup fica salvo e dá para desfazer.`
    if (!window.confirm(question)) return
    setBusy(true)
    const r = await window.cockpit.agents.apply(projectId, patchable.map((i) => i.path))
    setBusy(false)
    setMsg(`Liberado em ${r.applied} ${r.applied === 1 ? 'agente' : 'agentes'}${r.skipped.length ? ` · ${r.skipped.length} ignorado(s)` : ''}.`)
    scan()
  }
  const undo = async (): Promise<void> => {
    setBusy(true)
    const r = await window.cockpit.agents.undo()
    setBusy(false)
    setMsg(r.restored ? `${r.restored} ${r.restored === 1 ? 'arquivo restaurado' : 'arquivos restaurados'}.` : 'Nada para desfazer.')
    scan()
  }

  return (
    <div className="field">
      <span className="label">Liberar nos agentes</span>
      <span className="field-hint">
        Agentes com lista de ferramentas fechada (tools:) não enxergam o CodeGraph. Aqui o cockpit acrescenta mcp__codegraph nessa linha, com a sua
        confirmação.
      </span>
      {items === null ? (
        <span className="field-hint">verificando agentes…</span>
      ) : patchable.length === 0 && manual.length === 0 ? (
        <span className="field-hint">Todos os agentes já têm acesso ao grafo.</span>
      ) : null}
      {patchable.map((i) => (
        <div key={i.path} className="agent-patch">
          <span className="ext-path" title={i.path}>
            {name(i.path)} · {i.scope === 'user' ? 'usuário' : 'projeto'}
          </span>
          {i.patch.kind === 'patch' && <pre>{`- ${i.patch.before.trim()}\n+ ${i.patch.after.split(/\r?\n/).pop()!.trim()}`}</pre>}
        </div>
      ))}
      {manual.map((i) => (
        <div key={i.path} className="agent-patch">
          <span className="ext-path" title={i.path}>
            {name(i.path)} · editar à mão (formato de tools: não reconhecido)
          </span>
        </div>
      ))}
      <div className="row">
        {patchable.length > 0 && (
          <button type="button" className="btn" disabled={busy} onClick={() => void apply()}>
            liberar em {patchable.length} {patchable.length === 1 ? 'agente' : 'agentes'}
          </button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => void undo()}>
          desfazer última liberação
        </button>
      </div>
      {msg && <span className="field-hint">{msg}</span>}
    </div>
  )
}

/** Campo que captura uma combinação de teclas. */
function ShortcutField({
  action,
  value,
  conflict,
  onChange
}: {
  action: ShortcutAction
  value: string
  conflict: boolean
  onChange: (combo: string) => void
}): React.JSX.Element {
  const [capturing, setCapturing] = useState(false)
  const [hint, setHint] = useState('')

  useEffect(() => {
    if (!capturing) return
    shortcutCapture.active = true
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setCapturing(false)
        return
      }
      const combo = eventToCombo(e)
      if (!combo) {
        // Só modificador: continua esperando a tecla. Outra tecla: avisa em vez de ignorar.
        if (!isModifierOnly(e)) setHint('tecla não suportada')
        return
      }
      if (!isValidFor(action, combo)) {
        setHint(GLOBAL_ACTIONS.has(action) ? 'global: use dois modificadores' : 'use Ctrl ou Alt com uma tecla (ou F1–F12)')
        return
      }
      onChange(combo)
      setCapturing(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      shortcutCapture.active = false
      setHint('')
    }
  }, [capturing, onChange, action])

  return (
    <div className="shortcut-row">
      <span className="shortcut-label">{SHORTCUT_LABELS[action]}</span>
      <button
        type="button"
        className={`shortcut-key ${capturing ? 'capturing' : ''} ${conflict ? 'conflict' : ''}`}
        data-action={action}
        onClick={() => setCapturing(true)}
        onBlur={() => setCapturing(false)}
        title={conflict ? 'Mesmo atalho de outra ação' : 'Clique e pressione a nova combinação (Esc cancela)'}
      >
        {capturing ? hint || 'pressione as teclas…' : formatCombo(value)}
      </button>
      {value !== DEFAULT_SHORTCUTS[action] && (
        <button type="button" className="link-btn" onClick={() => onChange(DEFAULT_SHORTCUTS[action])}>
          padrão
        </button>
      )}
    </div>
  )
}

type PomodoroNumber = 'focusMin' | 'shortMin' | 'longMin' | 'cycles'

const POMODORO_FIELDS: { key: PomodoroNumber; label: string; unit: string }[] = [
  { key: 'focusMin', label: 'Foco', unit: 'min' },
  { key: 'shortMin', label: 'Pausa curta', unit: 'min' },
  { key: 'longMin', label: 'Pausa longa', unit: 'min' },
  { key: 'cycles', label: 'Pausa longa a cada', unit: 'focos' }
]

const numbersOf = (c: PomodoroConfig): Record<PomodoroNumber, string> => ({
  focusMin: String(c.focusMin),
  shortMin: String(c.shortMin),
  longMin: String(c.longMin),
  cycles: String(c.cycles)
})

/** Token manual do GitHub: salvo/apagado na hora, fora do "Salvar" das configurações. */
function GithubToken(): React.JSX.Element {
  const [token, setToken] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  return (
    <div className="field">
      <span className="label">Token manual (opcional)</span>
      <div className="pr-token-row">
        <input
          className="input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="ghp_… (nunca é exibido de volta)"
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
        <button
          type="button"
          className="btn"
          disabled={!token.trim()}
          onClick={async () => {
            const ok = await window.cockpit.prs.setToken(token.trim())
            setToken('')
            setMsg(ok ? { ok: true, text: 'Token salvo.' } : { ok: false, text: 'Não foi possível cifrar o token neste sistema.' })
          }}
        >
          salvar token
        </button>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            await window.cockpit.prs.setToken(null)
            setMsg({ ok: true, text: 'Token manual removido.' })
          }}
        >
          remover
        </button>
      </div>
      {msg && <span className={`field-hint ${msg.ok ? '' : 'pr-error'}`}>{msg.text}</span>}
    </div>
  )
}

export function Setup({ initial, onSaved, onCancel, activeProjectId = null, initialSection }: Props): React.JSX.Element {
  const firstRun = !initial
  const [section, setSection] = useState<Section>(initialSection ?? 'geral')
  const [projectsDir, setProjectsDir] = useState(initial?.projectsDir ?? '')
  const [vaultDir, setVaultDir] = useState(initial?.vaultDir ?? '')
  const [claudeCommand, setClaudeCommand] = useState(initial?.claudeCommand ?? 'claude')
  const [accent, setAccent] = useState(initial?.accent ?? ACCENTS[0])
  const [notifications, setNotifications] = useState(initial?.notifications ?? false)
  const [autoOpenObsidian, setAutoOpenObsidian] = useState(initial?.autoOpenObsidian ?? true)
  const [cdpEnabled, setCdpEnabled] = useState(initial?.cdpEnabled ?? false)
  const [openLinksInCockpit, setOpenLinksInCockpit] = useState(initial?.openLinksInCockpit ?? true)
  const [cdpPort, setCdpPort] = useState(String(initial?.cdpPort ?? 9333))
  const [extensions, setExtensions] = useState<string[]>(initial?.extensions ?? [])
  const [fontFamily, setFontFamily] = useState(initial?.terminalFontFamily ?? '')
  const [fontSize, setFontSize] = useState(initial?.terminalFontSize ?? 13)
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(initial?.shortcuts ?? DEFAULT_SHORTCUTS)
  const [finalizeMessage, setFinalizeMessage] = useState(initial?.finalizeMessage ?? DEFAULT_FINALIZE_MESSAGE)
  const [pomodoro, setPomodoro] = useState<Record<PomodoroNumber, string>>(() => numbersOf(initial?.pomodoro ?? DEFAULT_POMODORO))
  const [holdNotifications, setHoldNotifications] = useState(initial?.pomodoro.holdNotifications ?? true)
  const [quickCapture, setQuickCapture] = useState(initial?.quickCapture ?? true)
  const [dailyDir, setDailyDir] = useState(initial?.dailyDir ?? DEFAULT_DAILY_DIR)
  const [capture, setCapture] = useState<{ enabled: boolean; registered: boolean } | null>(null)
  const [extStatus, setExtStatus] = useState<ExtensionStatus[]>([])
  const [cdpNow, setCdpNow] = useState<{ enabled: boolean; port: number } | null>(null)
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (firstRun) return
    void window.cockpit.browser.extensions().then(setExtStatus)
    void window.cockpit.browser.cdpInfo().then(setCdpNow)
    void window.cockpit.capture.status().then(setCapture)
  }, [firstRun])

  const port = Number(cdpPort) || 9333
  const mcpSnippet = JSON.stringify(
    { mcpServers: { playwright: { command: 'npx', args: ['@playwright/mcp@latest', '--cdp-endpoint', `http://127.0.0.1:${port}`] } } },
    null,
    2
  )
  const restartNeeded = !!cdpNow && (cdpNow.enabled !== cdpEnabled || (cdpEnabled && cdpNow.port !== port))
  const extensionsChanged = JSON.stringify(extensions) !== JSON.stringify(initial?.extensions ?? [])

  // Atalhos repetidos.
  const conflicts = new Set<ShortcutAction>()
  for (const a of SHORTCUT_ACTIONS) for (const b of SHORTCUT_ACTIONS) if (a !== b && shortcuts[a] === shortcuts[b]) conflicts.add(a)

  const pick = async (title: string, current: string, set: (v: string) => void): Promise<void> => {
    const dir = await window.cockpit.dialog.pickFolder(title, current || undefined)
    if (dir) set(dir)
  }

  const save = async (): Promise<void> => {
    if (!projectsDir.trim()) {
      setSection('geral')
      setError('Escolha a pasta de projetos.')
      return
    }
    if (conflicts.size) {
      setSection('atalhos')
      setError('Há atalhos repetidos.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const cfg = await window.cockpit.config.set({
        projectsDir,
        vaultDir,
        claudeCommand,
        accent,
        notifications,
        cdpEnabled,
        cdpPort: port,
        extensions,
        terminalFontFamily: fontFamily,
        terminalFontSize: fontSize,
        finalizeMessage,
        autoOpenObsidian,
        openLinksInCockpit,
        shortcuts,
        pomodoro: sanitizePomodoroConfig({ ...pomodoro, holdNotifications }),
        quickCapture,
        dailyDir
      })
      onSaved(cfg)
    } catch {
      setError('Não foi possível salvar a configuração.')
      setSaving(false)
    }
  }

  const geral = (
    <>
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
        <span className="field-hint">Opcional. Notas ligadas aos projetos aparecem no painel Vault.</span>
      </div>

      <label className="check-row">
        <input type="checkbox" checked={autoOpenObsidian} onChange={(e) => setAutoOpenObsidian(e.target.checked)} />
        <span>
          Abrir o Obsidian automaticamente
          <span className="field-hint"> · ao iniciar o cockpit e antes de cada sessão do Claude, se o MCP do vault estiver fora do ar</span>
        </span>
      </label>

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

      <div className="field">
        <span className="label">Mensagem de finalização</span>
        <textarea
          className="input"
          rows={3}
          value={finalizeMessage}
          onChange={(e) => setFinalizeMessage(e.target.value)}
          aria-label="Mensagem de finalização"
          spellCheck={false}
        />
        <span className="field-hint">Enviada pelo botão "Finalizar sessão". Quando o Claude termina de responder, a aba fecha.</span>
      </div>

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
    </>
  )

  const terminal = (
    <>
      <div className="field">
        <span className="label">Fonte</span>
        <input
          className="input"
          value={fontFamily}
          onChange={(e) => setFontFamily(e.target.value)}
          placeholder="JetBrains Mono (embutida)"
          aria-label="Fonte do terminal"
          spellCheck={false}
        />
        <span className="field-hint">Nome de uma fonte instalada no Windows (ex.: Cascadia Code). Vazio usa a JetBrains Mono embutida.</span>
      </div>
      <div className="field">
        <span className="label">Tamanho · {fontSize}px</span>
        <input
          type="range"
          className="range"
          min={10}
          max={20}
          step={1}
          value={fontSize}
          onChange={(e) => setFontSize(Number(e.target.value))}
          aria-label="Tamanho da fonte do terminal"
        />
      </div>
      <div className="font-preview" style={{ fontFamily: fontStack(fontFamily), fontSize }}>
        <span className="fp-prompt">PS C:\Projetos\sgo&gt;</span> python manage.py runserver
        <br />
        <span className="fp-ok">✔</span> Watching for file changes · 0O 1l I| {'{}'} =&gt; !=
      </div>
    </>
  )

  const atalhos = (
    <>
      <span className="field-hint">Clique num atalho e pressione a nova combinação. Esc cancela.</span>
      <div className="shortcut-list">
        {SHORTCUT_ACTIONS.map((a) => (
          <ShortcutField
            key={a}
            action={a}
            value={shortcuts[a]}
            conflict={conflicts.has(a)}
            onChange={(combo) => setShortcuts((s) => ({ ...s, [a]: combo }))}
          />
        ))}
      </div>
      {conflicts.size > 0 && <span className="form-error">Dois atalhos iguais: troque um deles para salvar.</span>}
      <div>
        <button type="button" className="btn" onClick={() => setShortcuts(DEFAULT_SHORTCUTS)}>
          restaurar padrões
        </button>
      </div>
    </>
  )

  const navegador = (
    <>
      <label className="check-row">
        <input type="checkbox" checked={openLinksInCockpit} onChange={(e) => setOpenLinksInCockpit(e.target.checked)} />
        <span>
          Abrir links no navegador do cockpit
          <span className="field-hint"> · links do terminal, do vault e dos PRs abrem numa aba daqui; desligado, vão para o navegador do sistema</span>
        </span>
      </label>

      <div className="field">
        <span className="label">Controle pelo Claude Code</span>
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

      <div className="field">
        <span className="label">Extensões do Chrome</span>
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
    </>
  )

  const notificacoes = (
    <label className="check-row">
      <input type="checkbox" checked={notifications} onChange={(e) => setNotifications(e.target.checked)} />
      <span>
        Notificação do Windows quando o Claude esperar você
        <span className="field-hint"> · só quando a janela estiver fora de foco ou a sessão for de outro projeto</span>
      </span>
    </label>
  )

  const grafo = (
    <>
      <span className="field-hint">
        O CodeGraph indexa cada projeto e fica disponível como MCP nas sessões do Claude abertas pelo cockpit. Estado e reindexação ficam no rodapé.
      </span>
      <AgentAccess projectId={activeProjectId} />
    </>
  )

  const github = (
    <>
      <span className="field-hint">
        O painel de PRs usa o login do GitHub que o git já tem (Git Credential Manager). Se não houver, informe aqui um token de acesso pessoal com leitura dos
        repositórios. O token é cifrado pelo sistema e só o processo principal do cockpit o lê.
      </span>
      <GithubToken />
    </>
  )

  const produtividade = (
    <>
      <div className="field">
        <span className="label">Pomodoro</span>
        {POMODORO_FIELDS.map((f) => (
          <label key={f.key} className="num-row">
            <span>{f.label}</span>
            <input
              className="input"
              inputMode="numeric"
              value={pomodoro[f.key]}
              onChange={(e) => setPomodoro((p) => ({ ...p, [f.key]: e.target.value.replace(/\D/g, '').slice(0, 3) }))}
            />
            <span>{f.unit}</span>
          </label>
        ))}
        <span className="field-hint">A pausa começa sozinha; o próximo foco espera você. Vale a partir da próxima fase.</span>
      </div>

      <label className="check-row">
        <input type="checkbox" checked={holdNotifications} onChange={(e) => setHoldNotifications(e.target.checked)} />
        <span>
          Segurar "Claude terminou" durante o foco
          <span className="field-hint"> · sai tudo junto na pausa; pedidos de aprovação aparecem na hora</span>
        </span>
      </label>

      <label className="check-row">
        <input type="checkbox" checked={quickCapture} onChange={(e) => setQuickCapture(e.target.checked)} />
        <span>
          Captura rápida com {formatCombo(shortcuts.capture)} em qualquer programa
          <span className="field-hint"> · a combinação muda em Atalhos</span>
        </span>
      </label>
      {capture?.enabled && !capture.registered && (
        <span className="field-hint warn-hint">O atalho da captura rápida não pôde ser registrado: outro programa já o usa. Escolha outro em Atalhos.</span>
      )}

      <div className="field">
        <span className="label">Pasta do resumo do dia</span>
        <input className="input" value={dailyDir} onChange={(e) => setDailyDir(e.target.value)} placeholder={DEFAULT_DAILY_DIR} aria-label="Pasta do resumo do dia" spellCheck={false} />
        <span className="field-hint">Dentro do vault. Um arquivo por dia; o cockpit só altera o próprio bloco.</span>
      </div>
    </>
  )

  const content: Record<Section, React.JSX.Element> = { geral, terminal, atalhos, navegador, notificacoes, grafo, github, produtividade }

  return (
    <div className="setup">
      <form
        className={`setup-card ${firstRun ? '' : 'settings'}`}
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onCancel && !shortcutCapture.active) onCancel()
        }}
      >
        <div className="setup-head">
          <span className="label" style={{ color: 'var(--accent)' }}>
            {firstRun ? 'Primeira execução' : 'Configurações'}
          </span>
          <h1>{firstRun ? 'Configurar o cockpit' : 'Configurações'}</h1>
          {firstRun && <p>Aponte onde ficam seus projetos e o vault do Obsidian. Dá para mudar tudo depois.</p>}
        </div>

        {firstRun ? (
          <div className="setup-body">{geral}</div>
        ) : (
          <div className="settings-layout">
            <nav className="settings-nav" aria-label="Seções">
              {SECTIONS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`settings-tab ${section === s.id ? 'active' : ''}`}
                  aria-current={section === s.id}
                  onClick={() => setSection(s.id)}
                >
                  {s.label}
                  {s.id === 'atalhos' && conflicts.size > 0 && <span className="settings-warn">!</span>}
                </button>
              ))}
            </nav>
            <div className="setup-body settings-body">{content[section]}</div>
          </div>
        )}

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
