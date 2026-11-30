import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type CockpitApi, type PtyExit } from '@shared/ipc'

function subscribe<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as T))
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: CockpitApi = {
  config: {
    get: () => ipcRenderer.invoke(IPC.configGet),
    set: (config) => ipcRenderer.invoke(IPC.configSet, config)
  },
  dialog: {
    pickFolder: (title, defaultPath) => ipcRenderer.invoke(IPC.dialogPickFolder, title, defaultPath)
  },
  projects: {
    list: () => ipcRenderer.invoke(IPC.projectsList)
  },
  pty: {
    create: (opts) => ipcRenderer.invoke(IPC.ptyCreate, opts),
    write: (id, data) => ipcRenderer.send(IPC.ptyWrite, id, data),
    resize: (id, cols, rows) => ipcRenderer.send(IPC.ptyResize, id, cols, rows),
    kill: (id) => ipcRenderer.send(IPC.ptyKill, id),
    onData: (cb) => subscribe<[string, string]>(IPC.ptyData, cb),
    onExit: (cb) => subscribe<[PtyExit]>(IPC.ptyExit, cb)
  },
  window: {
    minimize: () => ipcRenderer.send(IPC.windowMinimize),
    toggleMaximize: () => ipcRenderer.send(IPC.windowToggleMaximize),
    close: () => ipcRenderer.send(IPC.windowClose),
    onMaximizedChanged: (cb) => subscribe<[boolean]>(IPC.windowMaximizedChanged, cb)
  },
  shell: {
    openExternal: (url) => ipcRenderer.send(IPC.shellOpenExternal, url)
  }
}

contextBridge.exposeInMainWorld('cockpit', api)
