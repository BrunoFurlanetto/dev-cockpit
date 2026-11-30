import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { IPC, type AppConfig, type PtyCreateOptions, type PtyCreated } from '@shared/ipc'
import { getConfig, isConfigured, setConfig } from './config'
import { listProjects, resolveProjectPath } from './projects'
import { killAll, killSession, resizeSession, shellName, spawnSession, writeSession } from './pty'

let mainWindow: BrowserWindow | null = null

// Permite isolar os dados do app (testes automatizados, perfis separados).
if (process.env['COCKPIT_USER_DATA']) app.setPath('userData', process.env['COCKPIT_USER_DATA'])

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    frame: false,
    show: false,
    backgroundColor: '#090D12',
    title: 'Dev Cockpit',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  const win = mainWindow
  win.once('ready-to-show', () => win.show())
  win.on('maximize', () => win.webContents.send(IPC.windowMaximizedChanged, true))
  win.on('unmaximize', () => win.webContents.send(IPC.windowMaximizedChanged, false))
  win.on('closed', () => {
    killAll()
    mainWindow = null
  })

  // Links externos nunca abrem dentro do cockpit.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault()
  })

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function openExternalSafe(url: string): void {
  try {
    const u = new URL(url)
    if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(u.toString())
  } catch {
    /* URL inválida */
  }
}

function registerIpc(): void {
  ipcMain.handle(IPC.configGet, () => (isConfigured() ? getConfig() : null))
  ipcMain.handle(IPC.configSet, (_e, cfg: AppConfig) => setConfig(cfg))

  ipcMain.handle(IPC.dialogPickFolder, async (e, title: string, defaultPath?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = {
      title: String(title ?? 'Escolher pasta'),
      defaultPath: typeof defaultPath === 'string' && defaultPath ? defaultPath : undefined,
      properties: ['openDirectory']
    }
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0]
  })

  ipcMain.handle(IPC.projectsList, () => listProjects(getConfig().projectsDir))

  ipcMain.handle(IPC.ptyCreate, (e, opts: PtyCreateOptions): PtyCreated => {
    const cfg = getConfig()
    const cwd = resolveProjectPath(cfg.projectsDir, String(opts?.projectId ?? ''))
    if (!cwd) throw new Error('Projeto inválido')
    const kind = opts.kind === 'claude' ? 'claude' : 'shell'
    const id = spawnSession({
      kind,
      cwd,
      cols: Number(opts.cols),
      rows: Number(opts.rows),
      claudeCommand: cfg.claudeCommand,
      owner: e.sender
    })
    const title = kind === 'claude' ? `claude · ${opts.projectId}` : shellName()
    return { id, title, cwd }
  })

  ipcMain.on(IPC.ptyWrite, (_e, id: string, data: string) => {
    if (typeof id === 'string' && typeof data === 'string') writeSession(id, data)
  })
  ipcMain.on(IPC.ptyResize, (_e, id: string, cols: number, rows: number) => {
    if (typeof id === 'string') resizeSession(id, Number(cols), Number(rows))
  })
  ipcMain.on(IPC.ptyKill, (_e, id: string) => {
    if (typeof id === 'string') killSession(id)
  })

  ipcMain.on(IPC.windowMinimize, (e) => BrowserWindow.fromWebContents(e.sender)?.minimize())
  ipcMain.on(IPC.windowToggleMaximize, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on(IPC.windowClose, (e) => BrowserWindow.fromWebContents(e.sender)?.close())

  ipcMain.on(IPC.shellOpenExternal, (_e, url: string) => {
    if (typeof url === 'string') openExternalSafe(url)
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    app.setAppUserModelId('dev.cockpit')
    registerIpc()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('before-quit', killAll)
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
