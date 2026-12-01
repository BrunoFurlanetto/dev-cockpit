import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow, screen, session, shell, WebContentsView, type Session, type WebContents } from 'electron'
import { IPC, type BrowserState, type BrowserTabState, type ExtensionStatus } from '@shared/ipc'
import { containerForPort } from './docker'
import { getBrowserState, saveBrowserState, type SavedBrowser } from './state'

/**
 * Janela do navegador do cockpit: BrowserWindow própria (barra em React) com
 * uma WebContentsView por aba, perfil isolado `persist:cockpit` e DevTools
 * encaixado embaixo. As páginas não têm preload nem acesso a Node.
 */

const PARTITION = 'persist:cockpit'
const TOP = 88 // abas (44) + endereço (44)
const FOOTER = 28
const DEVTOOLS_H = 300
const HOME_URL = 'about:blank'

interface Tab {
  id: number
  view: WebContentsView
  favicon: string | null
}

let win: BrowserWindow | null = null
let uiReady = false
let tabs: Tab[] = []
let activeId: number | null = null
let nextId = 1
let devtoolsView: WebContentsView | null = null
let overlay = false
let controlled = false
let quitting = false
let cdp = { enabled: false, port: 9333 }
let cdpTimer: NodeJS.Timeout | null = null
let saveTimer: NodeJS.Timeout | null = null
let extensionStatus: ExtensionStatus[] = []
let extensionsLoaded = false
let preloadPath = ''
let loadUi: (w: BrowserWindow) => void = () => undefined
let getMainWindow: () => BrowserWindow | null = () => null

export function configureBrowser(opts: {
  preload: string
  loadUi: (w: BrowserWindow) => void
  mainWindow: () => BrowserWindow | null
  cdp: { enabled: boolean; port: number }
}): void {
  preloadPath = opts.preload
  loadUi = opts.loadUi
  getMainWindow = opts.mainWindow
  cdp = opts.cdp
}

export function markQuitting(): void {
  quitting = true
}

function ses(): Session {
  return session.fromPartition(PARTITION)
}

let sessionPrepared = false
function prepareSession(): void {
  if (sessionPrepared) return
  sessionPrepared = true
  const s = ses()
  // Permissões negadas por padrão (só área de transferência e tela cheia).
  const allowed = new Set(['clipboard-sanitized-write', 'fullscreen'])
  s.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed.has(permission)))
  s.setPermissionCheckHandler((_wc, permission) => allowed.has(permission))
}

/** Carrega as extensões configuradas no perfil do navegador (uma vez por execução). */
export async function loadExtensions(paths: string[]): Promise<ExtensionStatus[]> {
  if (extensionsLoaded) return extensionStatus
  extensionsLoaded = true
  prepareSession()
  const out: ExtensionStatus[] = []
  for (const p of paths) {
    try {
      if (!existsSync(join(p, 'manifest.json'))) throw new Error('manifest.json não encontrado na pasta')
      const ext = await ses().extensions.loadExtension(p, { allowFileAccess: false })
      out.push({ path: p, ok: true, name: ext.name, error: null })
    } catch (e) {
      out.push({ path: p, ok: false, name: null, error: e instanceof Error ? e.message : String(e) })
    }
  }
  extensionStatus = out
  return out
}

export function getExtensionStatus(): ExtensionStatus[] {
  return extensionStatus
}

/** Texto digitado na barra → URL (http/https), ou busca no DuckDuckGo. */
export function normalizeInput(input: string): string {
  const t = input.trim()
  if (!t) return HOME_URL
  if (/^about:blank$/i.test(t)) return HOME_URL
  if (/^https?:\/\//i.test(t)) return t
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^(localhost|[\w.-]+):\d+/i.test(t)) {
    // Outros esquemas (file:, javascript:, chrome: …) viram busca.
    return `https://duckduckgo.com/?q=${encodeURIComponent(t)}`
  }
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(t)) return `http://${t}`
  if (!/\s/.test(t) && /^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(t)) return `https://${t}`
  return `https://duckduckgo.com/?q=${encodeURIComponent(t)}`
}

function safeUrl(url: string): string {
  return /^https?:\/\//i.test(url) || url === HOME_URL ? url : HOME_URL
}

function originOf(url: string): string | null {
  const m = url.match(/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d+)/i)
  return m ? containerForPort(Number(m[2])) : null
}

function tabState(t: Tab): BrowserTabState {
  const wc = t.view.webContents
  const url = wc.getURL()
  return {
    id: t.id,
    title: wc.getTitle() || (url && url !== HOME_URL ? url : 'Nova aba'),
    url: url === HOME_URL ? '' : url,
    favicon: t.favicon,
    loading: wc.isLoading(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    origin: originOf(url)
  }
}

export function browserState(): BrowserState {
  return {
    tabs: tabs.map(tabState),
    activeId,
    devtools: devtoolsView !== null,
    controlled,
    cdp: { enabled: cdp.enabled, port: cdp.port, active: cdp.enabled }
  }
}

function emit(): void {
  if (win && !win.isDestroyed() && uiReady) win.webContents.send(IPC.browserState, browserState())
  scheduleSave()
}

function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(persist, 400)
}

function persist(): void {
  if (!win || win.isDestroyed()) return
  const b = win.getNormalBounds()
  const urls = tabs.map((t) => t.view.webContents.getURL()).filter((u) => /^https?:\/\//i.test(u))
  const activeIdx = tabs.findIndex((t) => t.id === activeId)
  saveBrowserState({
    open: true,
    bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
    maximized: win.isMaximized(),
    urls,
    active: Math.max(0, Math.min(activeIdx, urls.length - 1))
  })
}

function layout(): void {
  if (!win || win.isDestroyed()) return
  const [w, h] = win.getContentSize()
  const dev = devtoolsView ? Math.min(DEVTOOLS_H, Math.max(120, h - TOP - FOOTER - 120)) : 0
  const pageH = Math.max(0, h - TOP - FOOTER - dev)
  for (const t of tabs) {
    const visible = t.id === activeId && !overlay
    t.view.setVisible(visible)
    if (visible) t.view.setBounds({ x: 0, y: TOP, width: w, height: pageH })
  }
  if (devtoolsView) {
    devtoolsView.setVisible(!overlay)
    devtoolsView.setBounds({ x: 0, y: TOP + pageH, width: w, height: dev })
  }
}

function activeTab(): Tab | undefined {
  return tabs.find((t) => t.id === activeId)
}

/** Atalhos de teclado também funcionam com o foco dentro da página. */
function handleShortcuts(wc: WebContents): void {
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const key = input.key.toLowerCase()
    const ctrl = input.control || input.meta
    let handled = true
    if (ctrl && !input.shift && key === 't') newTab()
    else if (ctrl && !input.shift && key === 'w' && activeId !== null) closeTab(activeId)
    else if (ctrl && !input.shift && key === 'l') focusAddress()
    else if ((ctrl && key === 'r') || key === 'f5') activeTab()?.view.webContents.reload()
    else if (key === 'f12') toggleDevtools()
    else if (input.alt && key === 'arrowleft') activeTab()?.view.webContents.navigationHistory.goBack()
    else if (input.alt && key === 'arrowright') activeTab()?.view.webContents.navigationHistory.goForward()
    else if (ctrl && key === 'tab') cycleTab(input.shift ? -1 : 1)
    else handled = false
    if (handled) event.preventDefault()
  })
}

function focusAddress(): void {
  if (win && !win.isDestroyed()) {
    win.webContents.focus()
    win.webContents.send(IPC.browserFocusAddress)
  }
}

function cycleTab(dir: number): void {
  if (tabs.length < 2) return
  const i = tabs.findIndex((t) => t.id === activeId)
  activate(tabs[(i + dir + tabs.length) % tabs.length].id)
}

export function newTab(url?: string, background = false): number {
  prepareSession()
  const view = new WebContentsView({
    webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false }
  })
  view.setBackgroundColor('#ffffff')
  const tab: Tab = { id: nextId++, view, favicon: null }
  const wc = view.webContents

  wc.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) newTab(target)
    return { action: 'deny' }
  })
  wc.on('will-navigate', (e, target) => {
    if (!/^https?:\/\//i.test(target) && target !== HOME_URL) e.preventDefault()
  })
  wc.on('page-title-updated', emit)
  wc.on('did-start-loading', emit)
  wc.on('did-stop-loading', emit)
  wc.on('did-navigate', () => {
    tab.favicon = null
    emit()
  })
  wc.on('did-navigate-in-page', emit)
  wc.on('page-favicon-updated', (_e, favicons) => {
    tab.favicon = favicons.find((f) => /^(https?:|data:image\/)/i.test(f)) ?? null
    emit()
  })
  wc.on('did-fail-load', (_e, code, desc, failedUrl, isMain) => {
    if (!isMain || code === -3) return // -3 = navegação abortada
    const html = `<!doctype html><meta charset="utf-8"><title>Erro</title><body style="font:14px system-ui;background:#0C1218;color:#DCE6EE;padding:40px">
      <h2 style="font-weight:600">Não foi possível abrir a página</h2><p style="color:#8A9AA9">${escapeHtml(failedUrl)}</p><p style="color:#F87171">${escapeHtml(desc)} (${code})</p></body>`
    void wc.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  })
  handleShortcuts(wc)

  win?.contentView.addChildView(view)
  tabs.push(tab)
  if (!background || activeId === null) activeId = tab.id
  layout()
  void wc.loadURL(safeUrl(url ? normalizeInput(url) : HOME_URL))
  if (!background) wc.focus()
  emit()
  return tab.id
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
}

export function closeTab(id: number): void {
  const i = tabs.findIndex((t) => t.id === id)
  if (i < 0) return
  const [tab] = tabs.splice(i, 1)
  if (activeId === id) {
    closeDevtools()
    activeId = tabs[Math.min(i, tabs.length - 1)]?.id ?? null
  }
  win?.contentView.removeChildView(tab.view)
  tab.view.webContents.close()
  if (tabs.length === 0) {
    win?.close()
    return
  }
  layout()
  activeTab()?.view.webContents.focus()
  emit()
}

export function activate(id: number): void {
  if (!tabs.some((t) => t.id === id) || id === activeId) return
  const hadDevtools = devtoolsView !== null
  closeDevtools()
  activeId = id
  if (hadDevtools) openDevtools()
  layout()
  activeTab()?.view.webContents.focus()
  emit()
}

function closeDevtools(): void {
  const t = activeTab()
  if (t && t.view.webContents.isDevToolsOpened()) t.view.webContents.closeDevTools()
  if (devtoolsView) {
    win?.contentView.removeChildView(devtoolsView)
    devtoolsView.webContents.close()
    devtoolsView = null
  }
}

function openDevtools(): void {
  const t = activeTab()
  if (!t || !win) return
  devtoolsView = new WebContentsView()
  win.contentView.addChildView(devtoolsView)
  t.view.webContents.setDevToolsWebContents(devtoolsView.webContents)
  t.view.webContents.openDevTools({ mode: 'detach', activate: false })
}

export function toggleDevtools(): void {
  if (devtoolsView) closeDevtools()
  else openDevtools()
  layout()
  emit()
}

export function navigate(input: string): void {
  const t = activeTab()
  if (!t) {
    newTab(input)
    return
  }
  void t.view.webContents.loadURL(safeUrl(normalizeInput(input)))
  t.view.webContents.focus()
}

export function back(): void {
  activeTab()?.view.webContents.navigationHistory.goBack()
}
export function forward(): void {
  activeTab()?.view.webContents.navigationHistory.goForward()
}
export function reload(): void {
  activeTab()?.view.webContents.reload()
}
export function stop(): void {
  activeTab()?.view.webContents.stop()
}
export function setOverlay(open: boolean): void {
  overlay = open
  layout()
}

function findChrome(): string | null {
  const candidates = [
    join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(process.env['LOCALAPPDATA'] ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe')
  ]
  return candidates.find((c) => c && existsSync(c)) ?? null
}

export function openInChrome(): void {
  const url = activeTab()?.view.webContents.getURL()
  if (!url || !/^https?:\/\//i.test(url)) return
  const chrome = findChrome()
  if (chrome) spawn(chrome, [url], { detached: true, stdio: 'ignore' }).unref()
  else void shell.openExternal(url)
}

export function backToCockpit(): void {
  const main = getMainWindow()
  if (!main) return
  if (main.isMinimized()) main.restore()
  main.show()
  main.focus()
}

/** Cliente CDP conectado? Conexões TCP estabelecidas na porta de depuração. */
function pollControlled(): void {
  if (!cdp.enabled) return
  execFile('netstat', ['-ano', '-p', 'TCP'], { windowsHide: true }, (err, stdout) => {
    if (err) return
    const local = new RegExp(`^\\s*TCP\\s+127\\.0\\.0\\.1:${cdp.port}\\s+\\S+\\s+ESTABLISHED`, 'im')
    const now = local.test(stdout)
    if (now !== controlled) {
      controlled = now
      emit()
    }
  })
}

function restoredBounds(saved: SavedBrowser | null): Partial<Electron.Rectangle> {
  const b = saved?.bounds
  if (!b) return { width: 1280, height: 860 }
  const area = screen.getDisplayMatching(b).workArea
  const ix = Math.max(0, Math.min(b.x + b.width, area.x + area.width) - Math.max(b.x, area.x))
  const iy = Math.max(0, Math.min(b.y + b.height, area.y + area.height) - Math.max(b.y, area.y))
  return ix >= 200 && iy >= 120 ? b : { width: Math.min(b.width, area.width), height: Math.min(b.height, area.height) }
}

/** Abre (ou foca) a janela do navegador; com URL, abre uma aba nova. */
export function openBrowser(url?: string, restore?: SavedBrowser | null): void {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    if (url) newTab(url)
    return
  }
  prepareSession()
  const saved = restore ?? getBrowserState()
  win = new BrowserWindow({
    ...restoredBounds(saved),
    minWidth: 640,
    minHeight: 420,
    frame: false,
    show: false,
    backgroundColor: '#090D12',
    title: 'Dev Cockpit · Browser',
    webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  const w = win
  uiReady = false
  w.once('ready-to-show', () => {
    if (saved?.maximized) w.maximize()
    w.show()
  })
  w.on('resize', () => {
    layout()
    scheduleSave()
  })
  w.on('move', scheduleSave)
  w.on('maximize', () => w.webContents.send(IPC.windowMaximizedChanged, true))
  w.on('unmaximize', () => w.webContents.send(IPC.windowMaximizedChanged, false))
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e, target) => {
    if (target !== w.webContents.getURL()) e.preventDefault()
  })
  handleShortcuts(w.webContents)
  w.on('close', () => {
    if (saveTimer) clearTimeout(saveTimer)
    persist()
    // Fechada pelo usuário (não pelo encerramento do app): não reabre na próxima vez.
    if (!quitting) saveBrowserState({ ...(getBrowserState() ?? { urls: [], active: 0, maximized: false }), open: false })
    // DevTools com webContents próprio precisa fechar ANTES da janela: fechar só no
    // 'closed' deixava a janela (e o app) travados no encerramento.
    closeDevtools()
    for (const t of tabs) {
      w.contentView.removeChildView(t.view)
      t.view.webContents.close()
    }
  })
  w.on('closed', () => {
    tabs = []
    activeId = null
    win = null
    if (cdpTimer) clearInterval(cdpTimer)
    cdpTimer = null
  })

  loadUi(w)

  const urls = url ? [url] : saved?.urls?.length ? saved.urls : [HOME_URL]
  const ids = urls.map((u, i) => newTab(u, i !== (url ? 0 : (saved?.active ?? 0))))
  activeId = ids[url ? 0 : Math.min(saved?.active ?? 0, ids.length - 1)] ?? ids[0]
  layout()
  if (cdp.enabled) {
    pollControlled()
    cdpTimer = setInterval(pollControlled, 3_000)
  }
}

export function onUiReady(sender: WebContents): void {
  if (win && sender === win.webContents) {
    uiReady = true
    emit()
  }
}

export function isBrowserWindow(sender: WebContents): boolean {
  return !!win && !win.isDestroyed() && sender === win.webContents
}

export function wasOpenLastTime(): SavedBrowser | null {
  const s = getBrowserState()
  return s?.open ? s : null
}

