import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { BrowserState, CockpitBrowserApi, IPC as IPC_DEF } from '@shared/ipc'

// Preload da barra da janela do navegador (as páginas abertas nas abas não têm preload).
// Só importa tipos de @shared: com duas entradas de preload, um import de valor viraria um
// chunk compartilhado, e preload em sandbox não carrega arquivos relativos. Os nomes dos
// canais são conferidos contra o IPC em tempo de compilação.
const IPC = {
  browserState: 'browser:state',
  browserReady: 'browser:ready',
  browserNewTab: 'browser:new-tab',
  browserCloseTab: 'browser:close-tab',
  browserActivate: 'browser:activate',
  browserNavigate: 'browser:navigate',
  browserBack: 'browser:back',
  browserForward: 'browser:forward',
  browserReload: 'browser:reload',
  browserStop: 'browser:stop',
  browserDevtools: 'browser:devtools',
  browserOpenChrome: 'browser:open-chrome',
  browserBackToCockpit: 'browser:back-to-cockpit',
  browserOverlay: 'browser:overlay',
  browserFocusAddress: 'browser:focus-address',
  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggle-maximize',
  windowClose: 'window:close',
  windowMaximizedChanged: 'window:maximized-changed'
} as const satisfies { [K in keyof typeof IPC_DEF]?: (typeof IPC_DEF)[K] }

function subscribe<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as T))
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: CockpitBrowserApi = {
  onState: (cb) => subscribe<[BrowserState]>(IPC.browserState, cb),
  ready: () => ipcRenderer.send(IPC.browserReady),
  newTab: (url) => ipcRenderer.send(IPC.browserNewTab, url),
  closeTab: (id) => ipcRenderer.send(IPC.browserCloseTab, id),
  activate: (id) => ipcRenderer.send(IPC.browserActivate, id),
  navigate: (input) => ipcRenderer.send(IPC.browserNavigate, input),
  back: () => ipcRenderer.send(IPC.browserBack),
  forward: () => ipcRenderer.send(IPC.browserForward),
  reload: () => ipcRenderer.send(IPC.browserReload),
  stop: () => ipcRenderer.send(IPC.browserStop),
  toggleDevtools: () => ipcRenderer.send(IPC.browserDevtools),
  openInChrome: () => ipcRenderer.send(IPC.browserOpenChrome),
  backToCockpit: () => ipcRenderer.send(IPC.browserBackToCockpit),
  setOverlay: (open) => ipcRenderer.send(IPC.browserOverlay, open),
  onFocusAddress: (cb) => subscribe<[]>(IPC.browserFocusAddress, cb),
  window: {
    minimize: () => ipcRenderer.send(IPC.windowMinimize),
    toggleMaximize: () => ipcRenderer.send(IPC.windowToggleMaximize),
    close: () => ipcRenderer.send(IPC.windowClose),
    onMaximizedChanged: (cb) => subscribe<[boolean]>(IPC.windowMaximizedChanged, cb)
  }
}

contextBridge.exposeInMainWorld('cockpitBrowser', api)
