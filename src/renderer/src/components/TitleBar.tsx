import { useEffect, useRef, useState } from 'react'
import type { DockerEngineStatus, ProjectInfo } from '@shared/ipc'
import { formatDuration } from '../format'
import { ClaudeLimit } from './ClaudeLimit'
import { ClockIcon, CloseIcon, GearIcon, GridIcon, MaximizeIcon, MinimizeIcon, PromptIcon, SunIcon, WinCloseIcon } from './Icons'

/** Id da aba fixa "Meu dia" (o @ a separa dos nomes de projeto). */
export const TODAY = '@today'

interface Props {
  openProjects: ProjectInfo[]
  active: string // 'home' | projectId
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onSettings: () => void
  showTabs: boolean
  /** Cronômetro do projeto ativo (tempo de hoje). */
  timer: { name: string; seconds: number } | null
  engine: DockerEngineStatus | null
  pomodoro: React.ReactNode
  onPalette?: () => void
  /** Atalho atual da paleta, já formatado (ex.: "Ctrl K"). */
  paletteCombo: string
  /** Projetos com alguma sessão do Claude esperando você. */
  waiting: Set<string>
}

function useClock(): string {
  const fmt = (): string => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  const [now, setNow] = useState(fmt)
  useEffect(() => {
    const t = setInterval(() => setNow(fmt()), 5_000)
    return () => clearInterval(t)
  }, [])
  return now
}

export function TitleBar({ openProjects, active, onSelect, onClose, onSettings, showTabs, timer, engine, pomodoro, onPalette, waiting, paletteCombo }: Props): React.JSX.Element {
  const clock = useClock()
  const [maximized, setMaximized] = useState(false)
  const tabs = useRef<HTMLElement>(null)
  // Com a barra cheia, a aba ativa rola para dentro da vista.
  useEffect(() => {
    tabs.current?.querySelector('.tab.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [active, openProjects.length])

  useEffect(() => window.cockpit.window.onMaximizedChanged(setMaximized), [])

  return (
    <header className="titlebar" onDoubleClick={(e) => e.target === e.currentTarget && window.cockpit.window.toggleMaximize()}>
      <div className="logo">
        <div className="logo-mark">
          <PromptIcon />
        </div>
        <span className="logo-text">
          DEV<span>//</span>COCKPIT
        </span>
      </div>

      {showTabs && (
        <nav ref={tabs} className="tabs" aria-label="Abas">
          <button className={`tab ${active === 'home' ? 'active' : ''}`} onClick={() => onSelect('home')}>
            <GridIcon />
            Projetos
          </button>
          <button className={`tab ${active === TODAY ? 'active' : ''}`} onClick={() => onSelect(TODAY)}>
            <SunIcon />
            Meu dia
          </button>
          {openProjects.map((p) => (
            <button
              key={p.id}
              className={`tab ${active === p.id ? 'active' : ''}`}
              onClick={() => onSelect(p.id)}
              onAuxClick={(e) => e.button === 1 && onClose(p.id)}
              title={p.path}
            >
              {active === p.id && <span className="dot" />}
              {p.name}
              {waiting.has(p.id) && <span className="wait-dot" title="Claude esperando você" aria-label="Claude esperando você" />}
              <span
                role="button"
                tabIndex={-1}
                aria-label={`Fechar ${p.name}`}
                className="tab-close"
                onClick={(e) => {
                  e.stopPropagation()
                  onClose(p.id)
                }}
              >
                <CloseIcon />
              </span>
            </button>
          ))}
        </nav>
      )}

      <div className="titlebar-right">
        {engine && (
          <span className="engine" title={engine.up ? `Docker Engine ${engine.version ?? ''} rodando` : 'Docker Engine parado'}>
            <span className="engine-dot" style={{ background: engine.up ? 'var(--ok)' : 'var(--faint)' }} />
            ENGINE
          </span>
        )}
        {showTabs && <ClaudeLimit />}
        {onPalette && (
          <button className="palette-btn" onClick={onPalette} title="Paleta de comandos">
            comandos <span>{paletteCombo}</span>
          </button>
        )}
        {pomodoro}
        {timer && (
          <span className="timer" title="Tempo neste projeto hoje (pausa após 5 min sem input ou com a janela fora de foco)">
            <ClockIcon />
            {timer.name} <span className="strong">{formatDuration(timer.seconds)} hoje</span>
          </span>
        )}
        {showTabs && (
          <button className="icon-btn" onClick={onSettings} aria-label="Configurações" title="Configurações">
            <GearIcon />
          </button>
        )}
        <span className="clock">{clock}</span>
        <div className="win-controls">
          <button className="win-btn" aria-label="Minimizar" onClick={() => window.cockpit.window.minimize()}>
            <MinimizeIcon />
          </button>
          <button
            className="win-btn"
            aria-label={maximized ? 'Restaurar' : 'Maximizar'}
            onClick={() => window.cockpit.window.toggleMaximize()}
          >
            <MaximizeIcon restored={maximized} />
          </button>
          <button className="win-btn close" aria-label="Fechar" onClick={() => window.cockpit.window.close()}>
            <WinCloseIcon />
          </button>
        </div>
      </div>
    </header>
  )
}
