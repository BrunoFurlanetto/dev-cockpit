import { useCallback, useEffect, useState } from 'react'
import type { AppConfig, ProjectInfo } from '@shared/ipc'
import { TitleBar } from './components/TitleBar'
import { Setup } from './components/Setup'
import { Home } from './components/Home'
import { ProjectView } from './components/ProjectView'

type Screen = 'loading' | 'setup' | 'main'

export function App(): React.JSX.Element {
  const [screen, setScreen] = useState<Screen>('loading')
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [projects, setProjects] = useState<ProjectInfo[] | null>(null)
  const [openTabs, setOpenTabs] = useState<ProjectInfo[]>([])
  const [active, setActive] = useState<string>('home')

  const loadProjects = useCallback(async () => {
    setProjects(await window.cockpit.projects.list())
  }, [])

  useEffect(() => {
    void window.cockpit.config.get().then((cfg) => {
      setConfig(cfg)
      setScreen(cfg ? 'main' : 'setup')
      if (cfg) void loadProjects()
    })
  }, [loadProjects])

  useEffect(() => {
    if (config) document.documentElement.style.setProperty('--accent', config.accent)
  }, [config])

  const onConfigSaved = (cfg: AppConfig): void => {
    const dirChanged = cfg.projectsDir !== config?.projectsDir
    setConfig(cfg)
    setSettingsOpen(false)
    setScreen('main')
    if (dirChanged) {
      setProjects(null)
      void loadProjects()
    }
  }

  const openProject = (p: ProjectInfo): void => {
    setOpenTabs((tabs) => (tabs.some((t) => t.id === p.id) ? tabs : [...tabs, p]))
    setActive(p.id)
  }

  const closeProject = (id: string): void => {
    const p = openTabs.find((t) => t.id === id)
    if (!p) return
    if (!window.confirm(`Fechar ${p.name}? As sessões de terminal deste projeto serão encerradas.`)) return
    const idx = openTabs.findIndex((t) => t.id === id)
    const next = openTabs.filter((t) => t.id !== id)
    setOpenTabs(next)
    if (active === id) setActive(next[Math.max(0, idx - 1)]?.id ?? 'home')
  }

  // Ctrl+Tab / Ctrl+Shift+Tab alternam entre as abas.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.key !== 'Tab') return
      e.preventDefault()
      e.stopPropagation()
      const order = ['home', ...openTabs.map((t) => t.id)]
      const i = order.indexOf(active)
      const n = (i + (e.shiftKey ? -1 : 1) + order.length) % order.length
      setActive(order[n])
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [openTabs, active])

  const activeProject = openTabs.find((t) => t.id === active)
  const showSetup = screen === 'setup' || settingsOpen

  return (
    <div className="app">
      <TitleBar
        openProjects={openTabs}
        active={settingsOpen ? '' : active}
        showTabs={screen === 'main'}
        onSelect={(id) => {
          setSettingsOpen(false)
          setActive(id)
        }}
        onClose={closeProject}
        onSettings={() => setSettingsOpen(true)}
      />

      <div className="app-body">
        {showSetup && (
          <div className="view">
            <Setup
              initial={config}
              onSaved={onConfigSaved}
              onCancel={settingsOpen ? () => setSettingsOpen(false) : undefined}
            />
          </div>
        )}

        {screen === 'main' && config && (
          <>
            <div className="view" hidden={showSetup || active !== 'home'}>
              <Home
                projectsDir={config.projectsDir}
                projects={projects}
                openIds={openTabs.map((t) => t.id)}
                active={!showSetup && active === 'home'}
                onOpen={openProject}
                onSettings={() => setSettingsOpen(true)}
                onRefresh={() => void loadProjects()}
              />
            </div>
            {/* Projetos abertos ficam montados (escondidos) para manter as sessões vivas. */}
            {openTabs.map((p) => (
              <div key={p.id} className="view" hidden={showSetup || active !== p.id}>
                <ProjectView project={p} active={!showSetup && active === p.id} accent={config.accent} />
              </div>
            ))}
          </>
        )}
      </div>

      <footer className="statusbar">
        {screen !== 'main' ? (
          <span>configure as pastas para começar</span>
        ) : activeProject && !showSetup ? (
          <>
            <span className="strong">⎇ {activeProject.branch ?? 'sem git'}</span>
            <span>{activeProject.path}</span>
            <span className="spacer" />
            <span>{activeProject.tags.join(' · ')}</span>
          </>
        ) : (
          <>
            <span>clique num projeto para abrir em nova aba · terminal já na pasta do projeto</span>
            <span className="spacer" />
            <span>{projects ? `${projects.length} projetos` : ''}</span>
          </>
        )}
      </footer>
    </div>
  )
}
