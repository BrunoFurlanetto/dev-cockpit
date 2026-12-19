import { BrowserWindow, globalShortcut, screen } from 'electron'
import { IPC } from '@shared/ipc'
import { getConfig } from './config'

/** Captura rápida: janela pequena, sempre no topo, aberta por atalho global do Windows. */

const WIDTH = 560
const HEIGHT = 132

let win: BrowserWindow | null = null
let registered: string | null = null
let options: { preload: string; loadUi: (w: BrowserWindow) => void } | null = null

function create(opts: NonNullable<typeof options>): BrowserWindow {
  const w = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: '#0C1218',
    title: 'Captura rápida',
    webPreferences: { preload: opts.preload, contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  // Clicar fora descarta, como numa paleta.
  w.on('blur', () => w.hide())
  w.on('closed', () => {
    win = null
  })
  opts.loadUi(w)
  return w
}

export function openCapture(): void {
  if (!options) return
  if (win?.isVisible()) {
    win.hide()
    return
  }
  const fresh = !win
  const w = (win ??= create(options))
  const show = (): void => {
    if (w.isDestroyed()) return
    // No monitor onde está o mouse, no terço de cima.
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    w.setBounds({ x: Math.round(area.x + (area.width - WIDTH) / 2), y: Math.round(area.y + area.height * 0.22), width: WIDTH, height: HEIGHT })
    w.show()
    w.focus()
    w.webContents.send(IPC.captureShown)
  }
  if (fresh) w.once('ready-to-show', show)
  else show()
}

export function closeCapture(): void {
  win?.hide()
}

/** Registra o atalho conforme a configuração; chamado no início e a cada mudança. */
export function applyCaptureShortcut(): void {
  const cfg = getConfig()
  if (registered) globalShortcut.unregister(registered)
  registered = null
  if (!cfg.quickCapture) return
  const combo = cfg.shortcuts.capture
  try {
    if (globalShortcut.register(combo, openCapture)) registered = combo
  } catch {
    /* combinação que o Windows não aceita: fica sem registro e as configurações avisam */
  }
}

export const captureStatus = (): { enabled: boolean; registered: boolean } => ({
  enabled: getConfig().quickCapture,
  registered: registered !== null
})

export function initCapture(opts: NonNullable<typeof options>): void {
  options = opts
  applyCaptureShortcut()
}

export function stopCapture(): void {
  globalShortcut.unregisterAll()
}
