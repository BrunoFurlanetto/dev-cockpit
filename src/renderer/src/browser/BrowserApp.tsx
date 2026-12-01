import { useEffect, useRef, useState } from 'react'
import type { BrowserState } from '@shared/ipc'
import { CloseIcon, MaximizeIcon, MinimizeIcon, PromptIcon, WinCloseIcon } from '../components/Icons'

const api = window.cockpitBrowser

const BackIcon = (): React.JSX.Element => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 18l-6-6 6-6" />
  </svg>
)
const ForwardIcon = (): React.JSX.Element => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 18l6-6-6-6" />
  </svg>
)
const ReloadIcon = (): React.JSX.Element => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
  </svg>
)

/** URL dividida para exibir o host em destaque. */
function splitUrl(url: string): { scheme: string; host: string; rest: string } | null {
  const m = url.match(/^(https?:\/\/)([^/?#]+)(.*)$/i)
  return m ? { scheme: m[1], host: m[2], rest: m[3] } : null
}

export function BrowserApp(): React.JSX.Element {
  const [state, setState] = useState<BrowserState>({ tabs: [], activeId: null, devtools: false, controlled: false, cdp: { enabled: false, port: 0, active: false } })
  const [editing, setEditing] = useState(false)
  const [address, setAddress] = useState('')
  const [maximized, setMaximized] = useState(false)
  // Favicons que não carregaram (ex.: /favicon.ico 404) voltam para o ponto.
  const [brokenIcons, setBrokenIcons] = useState<Set<string>>(new Set())
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const offs = [
      api.onState(setState),
      api.onFocusAddress(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }),
      api.window.onMaximizedChanged(setMaximized)
    ]
    api.ready()
    return () => offs.forEach((o) => o())
  }, [])

  const active = state.tabs.find((t) => t.id === state.activeId)

  // Fora da edição, a barra mostra a URL da aba ativa.
  useEffect(() => {
    if (!editing) setAddress(active?.url ?? '')
  }, [active?.url, active?.id, editing])

  // Aba nova vazia: foca a barra de endereço.
  useEffect(() => {
    if (active && !active.url && !active.loading) {
      inputRef.current?.focus()
    }
  }, [active?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    document.title = active ? `${active.title} · Dev Cockpit` : 'Dev Cockpit · Browser'
  }, [active?.title]) // eslint-disable-line react-hooks/exhaustive-deps

  const parts = active ? splitUrl(active.url) : null

  return (
    <div className="bw">
      <header className="bw-tabs" onDoubleClick={(e) => e.target === e.currentTarget && api.window.toggleMaximize()}>
        <div className="logo">
          <div className="logo-mark">
            <PromptIcon size={12} />
          </div>
          <span className="logo-text">
            DEV<span>//</span>COCKPIT <em>· BROWSER</em>
          </span>
        </div>
        <nav className="bw-tablist" aria-label="Abas">
          {state.tabs.map((t) => (
            <div
              key={t.id}
              role="tab"
              aria-selected={t.id === state.activeId}
              className={`bw-tab ${t.id === state.activeId ? 'active' : ''}`}
              onMouseDown={(e) => {
                if (e.button === 0) api.activate(t.id)
              }}
              onAuxClick={(e) => e.button === 1 && api.closeTab(t.id)}
              title={t.url || t.title}
            >
              {t.loading ? (
                <span className="bw-spinner" aria-label="carregando" />
              ) : t.favicon && !brokenIcons.has(t.favicon) ? (
                <img
                  className="bw-favicon"
                  src={t.favicon}
                  alt=""
                  onError={() => setBrokenIcons((b) => new Set(b).add(t.favicon!))}
                />
              ) : (
                <span className="bw-dot" />
              )}
              <span className="bw-tab-title">{t.title}</span>
              <button
                className="tab-close"
                aria-label={`Fechar ${t.title}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => api.closeTab(t.id)}
              >
                <CloseIcon size={9} />
              </button>
            </div>
          ))}
          <button className="bw-newtab" aria-label="Nova aba" title="Nova aba (Ctrl+T)" onClick={() => api.newTab()}>
            +
          </button>
        </nav>
        <div className="bw-drag" />
        <button className="link-btn bw-back" onClick={() => api.backToCockpit()}>
          ← cockpit
        </button>
        <div className="win-controls">
          <button className="win-btn" aria-label="Minimizar" onClick={() => api.window.minimize()}>
            <MinimizeIcon />
          </button>
          <button className="win-btn" aria-label={maximized ? 'Restaurar' : 'Maximizar'} onClick={() => api.window.toggleMaximize()}>
            <MaximizeIcon restored={maximized} />
          </button>
          <button className="win-btn close" aria-label="Fechar" onClick={() => api.window.close()}>
            <WinCloseIcon />
          </button>
        </div>
      </header>

      <div className="bw-toolbar">
        <button className="icon-btn" aria-label="Voltar" title="Voltar (Alt+←)" disabled={!active?.canGoBack} onClick={() => api.back()}>
          <BackIcon />
        </button>
        <button className="icon-btn" aria-label="Avançar" title="Avançar (Alt+→)" disabled={!active?.canGoForward} onClick={() => api.forward()}>
          <ForwardIcon />
        </button>
        {active?.loading ? (
          <button className="icon-btn" aria-label="Parar" title="Parar" onClick={() => api.stop()}>
            <CloseIcon size={10} />
          </button>
        ) : (
          <button className="icon-btn" aria-label="Recarregar" title="Recarregar (Ctrl+R)" onClick={() => api.reload()}>
            <ReloadIcon />
          </button>
        )}

        <form
          className={`bw-address ${editing ? 'editing' : ''}`}
          onSubmit={(e) => {
            e.preventDefault()
            api.navigate(address)
            setEditing(false)
            inputRef.current?.blur()
          }}
        >
          <span className={`bw-secure ${parts?.scheme.startsWith('https') ? 'https' : ''}`} aria-hidden="true" />
          {!editing && parts ? (
            <button
              type="button"
              className="bw-url"
              onClick={() => {
                setEditing(true)
                setTimeout(() => inputRef.current?.select(), 0)
              }}
            >
              <span className="scheme">{parts.scheme}</span>
              <span className="host">{parts.host}</span>
              <span className="rest">{parts.rest}</span>
            </button>
          ) : null}
          <input
            ref={inputRef}
            className={!editing && parts ? 'hidden-input' : ''}
            value={address}
            placeholder="digite um endereço ou busque"
            aria-label="Endereço"
            spellCheck={false}
            onFocus={(e) => {
              setEditing(true)
              e.target.select()
            }}
            onBlur={() => setEditing(false)}
            onChange={(e) => setAddress(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setAddress(active?.url ?? '')
                setEditing(false)
                e.currentTarget.blur()
              }
            }}
          />
          {active?.origin && (
            <span className="bw-origin" title="Container Docker que publica esta porta">
              {active.origin}
            </span>
          )}
        </form>

        <span className="bw-profile">perfil: cockpit</span>
        <button className={`mini-btn ${state.devtools ? 'on' : ''}`} aria-pressed={state.devtools} title="DevTools (F12)" onClick={() => api.toggleDevtools()}>
          DevTools
        </button>
        <button className="mini-btn" disabled={!parts} onClick={() => api.openInChrome()}>
          abrir no Chrome ↗
        </button>
      </div>

      <div className="bw-page">{state.tabs.length === 0 && <span className="vault-empty center">Sem abas abertas.</span>}</div>

      <footer className="statusbar bw-footer">
        {state.cdp.enabled ? (
          state.controlled ? (
            <span className="bw-control on">
              <span className="dot" /> controle do Claude Code: ativo (CDP 127.0.0.1:{state.cdp.port})
            </span>
          ) : (
            <span className="bw-control">
              <span className="dot" /> CDP pronto em 127.0.0.1:{state.cdp.port} · nenhum cliente conectado
            </span>
          )
        ) : (
          <span>controle pelo Claude desligado (Configurações)</span>
        )}
        <span className="spacer" />
        <span>
          {state.tabs.length} {state.tabs.length === 1 ? 'aba' : 'abas'} · perfil isolado
        </span>
      </footer>
    </div>
  )
}
