import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Notification, screen, shell } from 'electron'
import { IPC, type AppConfig, type CloneResult, type CreateRepoResult, type ContainerAction, type PtyCreateOptions, type PtyCreated, type SaveResult, type TodosChange } from '@shared/ipc'
import { parseDay } from '@shared/dates'
import { reportCsv } from '@shared/report'
import { getConfig, isConfigured, setConfig } from './config'
import { listProjects, resolveProjectPath } from './projects'
import {
  containerAction,
  getSummary,
  listProjectContainers,
  projectStats,
  setKnownProjects,
  startDocker,
  startDockerDesktop,
  stopDocker,
  subscribeLogs,
  unsubscribeLogs
} from './docker'
import { addCustomCommand, listCommands, removeCustomCommand, resolveCommand } from './commands'
import { diffForSuggestion, gitCommit, gitDiff, gitDiscard, gitStatus } from './git'
import { isTestCommand, lastTestResult, suggestCommitMessage, testCollector } from './tests'
import {
  getProjectNotes,
  getVaultIndex,
  getVaultSummary,
  openInObsidian,
  readNote,
  searchVault,
  setVaultProjects,
  startVault,
  stopVault,
  toggleTask
} from './vault'
import { closeProjectDocs, openProjectDocs, readDoc, searchDocs } from './projectDocs'
import {
  answerAsk,
  claudeArgs,
  getSessionStates,
  isSessionId,
  registerSession,
  sessionExited,
  sessionInput,
  sessionOutput,
  setBoard,
  startClaudeHooks,
  graphArgs,
  onModelSeen,
  getLimits,
  onLimitsChanged,
  stopClaudeHooks
} from './claudeHooks'
import { approveSpec, featureDetail, featureList, linkProject, projectAlerts, projectDraft, specByPath } from './features'
import { projectSetup } from './setup'
import { markSecret, scanHistory, securityView, testProtection, watchStatuses } from './security'
import { validateRepoName } from '@shared/repoName'
import type { ActionResult } from '@shared/sdd'
import { codegraphAvailable, ensureIndex, graphStatus, initCodegraph, reindex } from './codegraph'
import { applyAgents, applyModels, listAgents, scanAgents, scanModels, undoAgents } from './agentTools'
import { isAgentName } from '@shared/agents'
import { parseCloneLink } from '@shared/cloneLink'
import { cancelClone, cloneBusy, cloneRepo } from './clone'
import { cancelCreate, createAndClone } from './createRepo'
import { psQuote } from './codegraphCore'
import { createRepository, listPullRequests, pullRequestDetail, setGithubToken } from './github'
import { obsidianStatus, openObsidian, openObsidianAtStartup, waitObsidianReady } from './obsidian'
import {
  activate as browserActivate,
  back as browserBack,
  backToCockpit,
  closeTab,
  configureBrowser,
  forward as browserForward,
  getExtensionStatus,
  isBrowserWindow,
  loadExtensions,
  markQuitting,
  navigate as browserNavigate,
  newTab,
  onUiReady,
  openBrowser,
  openInChrome,
  reload as browserReload,
  setOverlay,
  stop as browserStop,
  toggleDevtools,
  wasOpenLastTime
} from './browser'
import { applyCaptureShortcut, captureStatus, closeCapture, initCapture, openCapture, stopCapture } from './capture'
import { getDaily, getReport, saveDaily } from './daily'
import {
  focusPause,
  focusResume,
  focusStart,
  focusStop,
  holdNotice,
  pomodoroCounts,
  pomodoroState,
  startPomodoro,
  stopPomodoroClock
} from './pomodoro'
import { killAll, killSession, resizeSession, shellName, spawnSession, writeSession } from './pty'
import { listSshServers, removeSshServer, resolveSshCommand, saveSshServer, sshPassword } from './ssh'
import { passwordResponder } from './sshCore'
import {
  clearSession,
  getInitialState,
  getPromptHistory,
  getTodos,
  saveTodos,
  addTodo,
  allTodos,
  getResumeNotes,
  setResumeNote,
  setTodoDone,
  todoCounts,
  getWindowState,
  savePrompt,
  saveSession,
  saveWindowState,
  setLayout,
  setPinned,
  touchProject,
  getNewestModels,
  getModelSnooze,
  noteModelSeen,
  snoozeModelNotice,
  type WindowState
} from './state'
import {
  getActiveProject,
  registerInput,
  setActiveProject,
  setFocused,
  startTimeTracking,
  stopTimeTracking,
  summary
} from './time'

let mainWindow: BrowserWindow | null = null
/** pty → id da conversa do Claude (para limpar o aviso quando o usuário digita). */
const ptyClaude = new Map<string, string>()

// Pasta de dados fixa em %APPDATA%\dev-cockpit: o nome "Dev Cockpit" do instalador não muda onde
// ficam configurações, sessão e tempo. COCKPIT_USER_DATA isola os dados (testes, perfis separados).
app.setPath('userData', process.env['COCKPIT_USER_DATA'] || join(app.getPath('appData'), 'dev-cockpit'))

// CDP (controle do navegador pelo Claude Code): precisa ser ligado antes do app ficar pronto.
// O Chromium escuta só em 127.0.0.1. Vale a configuração lida agora (mudanças após reiniciar).
const startupConfig = getConfig()
const cdpAtStartup = { enabled: startupConfig.cdpEnabled, port: startupConfig.cdpPort }
if (cdpAtStartup.enabled) {
  app.commandLine.appendSwitch('remote-debugging-port', String(cdpAtStartup.port))
  app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1')
}

/** Usa a posição salva só se ela ainda cair (em boa parte) dentro de algum monitor. */
function restoredBounds(saved: WindowState | null): Partial<Electron.Rectangle> {
  if (!saved || saved.x === undefined || saved.y === undefined) {
    return { width: saved?.width ?? 1440, height: saved?.height ?? 900 }
  }
  const rect = { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
  const area = screen.getDisplayMatching(rect).workArea
  const ix = Math.max(0, Math.min(rect.x + rect.width, area.x + area.width) - Math.max(rect.x, area.x))
  const iy = Math.max(0, Math.min(rect.y + rect.height, area.y + area.height) - Math.max(rect.y, area.y))
  const visible = ix >= Math.min(200, rect.width) && iy >= Math.min(120, rect.height)
  return visible ? rect : { width: Math.min(rect.width, area.width), height: Math.min(rect.height, area.height) }
}

function createWindow(): void {
  const saved = getWindowState()
  mainWindow = new BrowserWindow({
    ...restoredBounds(saved),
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
  win.once('ready-to-show', () => {
    if (saved?.maximized) win.maximize()
    win.show()
  })
  win.on('maximize', () => win.webContents.send(IPC.windowMaximizedChanged, true))
  win.on('unmaximize', () => win.webContents.send(IPC.windowMaximizedChanged, false))

  // Posição/tamanho: grava com debounce e ao fechar.
  let boundsTimer: NodeJS.Timeout | null = null
  const persistBounds = (): void => {
    if (win.isDestroyed() || win.isMinimized()) return
    const b = win.getNormalBounds()
    saveWindowState({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() })
  }
  const schedulePersist = (): void => {
    if (boundsTimer) clearTimeout(boundsTimer)
    boundsTimer = setTimeout(persistBounds, 500)
  }
  win.on('resize', schedulePersist)
  win.on('move', schedulePersist)
  win.on('maximize', schedulePersist)
  win.on('unmaximize', schedulePersist)
  win.on('close', () => {
    persistBounds()
    // Fechar a janela principal encerra o app: o navegador aberto deve voltar na próxima vez.
    markQuitting()
  })

  win.on('focus', () => setFocused(true))
  win.on('blur', () => setFocused(false))

  win.on('closed', () => {
    // Sem a janela principal, o navegador também fecha (e o app encerra).
    for (const w of BrowserWindow.getAllWindows()) if (w !== win && !w.isDestroyed()) w.close()
    if (boundsTimer) clearTimeout(boundsTimer)
    setFocused(false)
    killAll()
    mainWindow = null
  })

  // Links externos nunca navegam a janela principal: vão para o navegador do cockpit (ou do sistema).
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
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return
    if (getConfig().openLinksInCockpit) openBrowser(u.toString())
    else void shell.openExternal(u.toString())
  } catch {
    /* URL inválida */
  }
}

/** Notificação do Windows; o clique traz a janela e, com tag, leva ao projeto e à sessão. */
function showNotification(title: string, body: string, tag: string): void {
  if (!Notification.isSupported()) return
  const n = new Notification({ title: title.slice(0, 120), body: body.slice(0, 300), silent: false })
  n.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    if (tag) mainWindow.webContents.send(IPC.notifyClick, tag)
  })
  n.show()
}

function sendMain(channel: string, ...args: unknown[]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args)
}

function registerIpc(): void {
  ipcMain.handle(IPC.configGet, () => (isConfigured() ? getConfig() : null))
  ipcMain.handle(IPC.configSet, (_e, cfg: AppConfig) => {
    const before = getConfig().vaultDir
    const saved = setConfig(cfg)
    if (saved.vaultDir !== before) void startVault(saved.vaultDir)
    applyCaptureShortcut()
    return saved
  })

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

  ipcMain.handle(IPC.projectsList, async () => {
    const list = await listProjects(getConfig().projectsDir)
    await setKnownProjects(list)
    setVaultProjects(list)
    return list
  })

  ipcMain.handle(IPC.projectsClone, async (e, link: string): Promise<CloneResult> => {
    const target = parseCloneLink(String(link ?? ''))
    if (!target) return { ok: false, canceled: false, message: 'Link do GitHub inválido.' }
    const sender = e.sender
    return cloneRepo(getConfig().projectsDir, target, (p) => {
      if (!sender.isDestroyed()) sender.send(IPC.projectsCloneProgress, p)
    })
  })
  ipcMain.on(IPC.projectsCloneCancel, () => {
    cancelCreate()
    cancelClone()
  })
  ipcMain.handle(IPC.projectsCreateRepo, async (e, name: unknown, isPrivate: unknown): Promise<CreateRepoResult> => {
    const sender = e.sender
    const projectsDir = getConfig().projectsDir
    return createAndClone(projectsDir, String(name ?? ''), isPrivate !== false, {
      create: createRepository,
      clone: (target) =>
        cloneRepo(projectsDir, target, (p) => {
          if (!sender.isDestroyed()) sender.send(IPC.projectsCloneProgress, p)
        }),
      cloneBusy
    })
  })

  ipcMain.handle(IPC.projectsCreateLocal, async (_e, raw: unknown): Promise<ActionResult> => {
    const name = typeof raw === 'string' ? raw : ''
    const invalid = validateRepoName(name)
    if (invalid) return { ok: false, canceled: false, message: invalid.replace('do repositório', 'do projeto') }
    const dir = resolveProjectPath(getConfig().projectsDir, name)
    if (!dir) return { ok: false, canceled: false, message: 'Nome inválido.' }
    try {
      await fs.mkdir(dir)
      return { ok: true, message: name }
    } catch (err) {
      const exists = (err as NodeJS.ErrnoException).code === 'EEXIST'
      return { ok: false, canceled: false, message: exists ? 'Já existe uma pasta com esse nome.' : 'Não foi possível criar a pasta.' }
    }
  })

  ipcMain.handle(IPC.ptyCreate, async (e, opts: PtyCreateOptions): Promise<PtyCreated> => {
    const cfg = getConfig()
    const cwd = resolveProjectPath(cfg.projectsDir, String(opts?.projectId ?? ''))
    if (!cwd) throw new Error('Projeto inválido')
    const kind = opts.kind === 'claude' || opts.kind === 'command' ? opts.kind : 'shell'
    let command: string | undefined
    let title: string
    let claudeId: string | null = null
    let sshServerId: string | null = null
    if (kind === 'claude') {
      // A primeira sessão do boot não nasce sem grafo por causa da checagem em andamento.
      await codegraphAvailable().catch(() => false)
      // Agente só se existir de fato nas pastas de agentes (nunca texto livre na linha de comando).
      const agent =
        isAgentName(opts.agent) && (await listAgents(cwd)).some((a) => a.name === opts.agent) ? opts.agent : null
      const agentArg = agent ? ` --agent ${psQuote(agent)}` : ''
      if (isSessionId(opts.claudeSessionId)) {
        claudeId = opts.claudeSessionId
        command = cfg.claudeCommand + claudeArgs(claudeId, Boolean(opts.resume), cwd) + agentArg
      } else {
        command = cfg.claudeCommand + (opts.continueConversation ? ' --continue' : '') + graphArgs(cwd) + agentArg
      }
      // Com agente, a aba mostra só ele (o projeto já está na aba de cima e no tooltip).
      title = agent ? `claude · @${agent}` : `claude · ${opts.projectId}`
    } else if (kind === 'command') {
      // Só comandos detectados no projeto, cadastrados pelo usuário ou servidores SSH cadastrados.
      const ssh = typeof opts.commandId === 'string' ? resolveSshCommand(String(opts.projectId), opts.commandId) : null
      const def = ssh ?? (typeof opts.commandId === 'string' ? await resolveCommand(opts.projectId, cwd, opts.commandId) : null)
      if (!def) throw new Error('Comando inválido')
      command = def.command
      title = def.title
      sshServerId = ssh?.serverId ?? null
    } else {
      title = shellName()
    }
    if (claudeId) registerSession(claudeId, Boolean(opts.resume))
    const sid = claudeId
    const sender = e.sender
    const tests =
      kind === 'command' && !sshServerId && typeof opts.commandId === 'string' && isTestCommand(opts.commandId, title)
        ? testCollector(opts.projectId, opts.commandId, title, (r) => {
            if (!sender.isDestroyed()) sender.send(IPC.testsChanged, opts.projectId, r)
          })
        : null
    // SSH: o main digita a senha salva no primeiro prompt; ela nunca passa pelo renderer.
    let ptyId = ''
    const sshServer = sshServerId
    const fillPassword = sshServer ? passwordResponder(() => sshPassword(sshServer), (d) => writeSession(ptyId, d)) : null
    const id = spawnSession({
      kind,
      cwd,
      cols: Number(opts.cols),
      rows: Number(opts.rows),
      command,
      owner: e.sender,
      detectUrls: sshServer ? false : undefined,
      onOutput: sid
        ? (data) => sessionOutput(sid, data.length)
        : tests
          ? (data) => tests.data(data)
          : fillPassword ?? undefined,
      onExit: sid
        ? () => {
            sessionExited(sid)
            for (const [p, s] of ptyClaude) if (s === sid) ptyClaude.delete(p)
          }
        : tests
          ? (code) => tests.exit(code)
          : undefined
    })
    ptyId = id
    if (sid) ptyClaude.set(id, sid)
    return { id, title, cwd }
  })

  ipcMain.on(IPC.ptyWrite, (_e, id: string, data: string) => {
    if (typeof id === 'string' && typeof data === 'string') {
      writeSession(id, data)
      registerInput()
      const sid = ptyClaude.get(id)
      if (sid) sessionInput(sid)
    }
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

  // Sessão, fixados, último acesso, layout.
  ipcMain.handle(IPC.stateInitial, () => getInitialState())
  ipcMain.on(IPC.sessionSave, (_e, session: unknown) => saveSession(session))
  ipcMain.on(IPC.sessionClear, () => clearSession())
  ipcMain.handle(IPC.projectsSetPinned, (_e, id: unknown, pinned: unknown) => setPinned(id, Boolean(pinned)))
  ipcMain.handle(IPC.projectsTouch, (_e, id: unknown) => touchProject(id))
  ipcMain.on(IPC.layoutSet, (_e, id: unknown, layout: unknown) => setLayout(id, layout))

  // Tempo por projeto.
  ipcMain.on(IPC.timeSetActive, (_e, id: unknown) => setActiveProject(typeof id === 'string' ? id : null))
  ipcMain.on(IPC.timeActivity, () => registerInput())
  ipcMain.handle(IPC.timeGet, () => summary())

  // Docker.
  const pid = (v: unknown): string => (typeof v === 'string' ? v : '')
  ipcMain.handle(IPC.dockerSummary, () => getSummary())
  ipcMain.handle(IPC.dockerContainers, (_e, id: unknown) => listProjectContainers(pid(id)))
  ipcMain.handle(IPC.dockerStats, (_e, id: unknown) => projectStats(pid(id)))
  ipcMain.handle(IPC.dockerAction, (_e, id: unknown, containerId: unknown, action: unknown) => {
    if (action !== 'start' && action !== 'stop' && action !== 'restart') throw new Error('Ação inválida')
    return containerAction(pid(id), pid(containerId), action as ContainerAction)
  })
  ipcMain.on(IPC.dockerLogsSubscribe, (e, id: unknown) => pid(id) && subscribeLogs(pid(id), e.sender))
  ipcMain.on(IPC.dockerLogsUnsubscribe, (e, id: unknown) => pid(id) && unsubscribeLogs(pid(id), e.sender))
  ipcMain.handle(IPC.dockerStartDesktop, () => startDockerDesktop())

  // Comandos do projeto.
  const projectPath = (id: unknown): string => {
    const p = resolveProjectPath(getConfig().projectsDir, pid(id))
    if (!p) throw new Error('Projeto inválido')
    return p
  }
  ipcMain.handle(IPC.commandsList, (_e, id: unknown) => listCommands(pid(id), projectPath(id)))
  ipcMain.handle(IPC.commandsAddCustom, (_e, id: unknown, label: unknown, command: unknown) =>
    addCustomCommand(pid(id), projectPath(id), String(label ?? ''), String(command ?? ''))
  )
  ipcMain.handle(IPC.commandsRemoveCustom, (_e, id: unknown, commandId: unknown) =>
    removeCustomCommand(pid(id), projectPath(id), pid(commandId))
  )

  // Servidores SSH do projeto (senha cifrada no main, nunca devolvida).
  ipcMain.handle(IPC.sshList, (_e, id: unknown) => {
    projectPath(id)
    return listSshServers(pid(id))
  })
  ipcMain.handle(IPC.sshSave, (_e, id: unknown, server: unknown, password: unknown) => {
    projectPath(id)
    return saveSshServer(pid(id), server, password)
  })
  ipcMain.handle(IPC.sshRemove, (_e, id: unknown, serverId: unknown) => {
    projectPath(id)
    return removeSshServer(pid(id), serverId)
  })

  // Vault.
  const str = (v: unknown): string => (typeof v === 'string' ? v : '')
  ipcMain.handle(IPC.vaultIndex, () => getVaultIndex())
  ipcMain.handle(IPC.vaultNote, (_e, p: unknown) => readNote(str(p)))
  ipcMain.handle(IPC.vaultSearch, (_e, q: unknown) => searchVault(str(q)))
  ipcMain.handle(IPC.vaultProjectNotes, (_e, id: unknown) => getProjectNotes(pid(id)))
  ipcMain.handle(IPC.vaultSummary, () => getVaultSummary())
  ipcMain.on(IPC.vaultOpenObsidian, (_e, p: unknown) => openInObsidian(str(p)))
  // Docs do projeto (modo Projeto do painel Vault).
  ipcMain.handle(IPC.docsIndex, (_e, id: unknown) => {
    const root = resolveProjectPath(getConfig().projectsDir, pid(id))
    if (!root) return null
    return openProjectDocs(pid(id), root, (change) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.docsChanged, change)
    })
  })
  ipcMain.handle(IPC.docsNote, (_e, id: unknown, p: unknown) => readDoc(pid(id), str(p)))
  ipcMain.handle(IPC.docsSearch, (_e, id: unknown, q: unknown) => searchDocs(pid(id), str(q)))
  ipcMain.handle(IPC.vaultToggleTask, (_e, p: unknown, line: unknown, checked: unknown) =>
    toggleTask(str(p), Number(line), Boolean(checked))
  )

  // Claude: estado das sessões, notificações e histórico de prompts.
  ipcMain.handle(IPC.claudeStates, () => getSessionStates())
  ipcMain.handle(IPC.claudeBoard, (_e, id: unknown, on: unknown) => {
    if (isSessionId(id)) setBoard(id, on === true)
  })
  ipcMain.handle(IPC.claudeAnswer, (_e, id: unknown, askId: unknown, answers: unknown, log: unknown) => isSessionId(id) && answerAsk(id, str(askId), answers, log))
  ipcMain.handle(IPC.claudeLimits, () => getLimits())

  // Specs, segurança e rascunho: o renderer manda o id; pastas e scripts são resolvidos aqui.
  ipcMain.handle(IPC.projectsAlerts, async () => projectAlerts(await listProjects(getConfig().projectsDir)))
  ipcMain.handle(IPC.sddLink, (_e, id: unknown, folder: unknown) => {
    projectPath(id)
    linkProject(pid(id), typeof folder === 'string' ? folder : null)
  })
  ipcMain.handle(IPC.sddFeatures, (_e, id: unknown) => featureList(pid(id), projectPath(id)))
  ipcMain.handle(IPC.sddFeature, (_e, id: unknown, p: unknown) => featureDetail(pid(id), projectPath(id), str(p)))
  ipcMain.handle(IPC.sddSpec, (_e, p: unknown) => specByPath(str(p)))
  ipcMain.handle(IPC.sddDraft, (_e, id: unknown) => projectDraft(pid(id), projectPath(id)))
  ipcMain.handle(IPC.sddSetup, (_e, id: unknown) => projectSetup(pid(id), projectPath(id)))
  ipcMain.handle(IPC.sddApprove, (e, id: unknown, p: unknown, hash: unknown): Promise<ActionResult> | ActionResult => {
    if (e.sender !== mainWindow?.webContents) return { ok: false, canceled: false, message: 'A aprovação só vale pela janela principal.' }
    // Com o CDP ligado, qualquer processo local (um agente, por exemplo) controla esta janela e clicaria por você.
    if (cdpAtStartup.enabled)
      return {
        ok: false,
        canceled: false,
        message: 'Aprovação bloqueada: o controle do navegador (CDP) está ligado e permitiria a um agente clicar por você. Desligue em Configurações e reinicie o cockpit.'
      }
    return approveSpec(pid(id), projectPath(id), str(p), str(hash))
  })
  ipcMain.handle(IPC.securityGet, (_e, id: unknown) => securityView(pid(id), projectPath(id)))
  ipcMain.handle(IPC.securityTest, (_e, id: unknown) => testProtection(pid(id), projectPath(id)))
  ipcMain.handle(IPC.securityScan, (_e, id: unknown) => scanHistory(pid(id), projectPath(id)))
  ipcMain.handle(IPC.securityMark, (_e, id: unknown, finding: unknown, status: unknown) => markSecret(pid(id), str(finding), status))
  ipcMain.on(IPC.notifyShow, (_e, input: unknown) => {
    const n = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    const notice = { title: str(n['title']), body: str(n['body']), tag: str(n['tag']), project: str(n['project']) }
    if (!holdNotice(notice, n['kind'] === 'approval' ? 'approval' : 'done')) showNotification(notice.title, notice.body, notice.tag)
  })
  ipcMain.handle(IPC.promptHistory, (_e, p: unknown) => getPromptHistory(str(p)))
  ipcMain.handle(IPC.promptSave, (_e, p: unknown, entry: unknown) => savePrompt(p, entry))

  // Git e testes.
  const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 2000) : [])
  ipcMain.handle(IPC.gitStatus, (_e, id: unknown) => gitStatus(projectPath(id)))
  ipcMain.handle(IPC.gitDiff, (_e, id: unknown, p: unknown) => gitDiff(projectPath(id), str(p)))
  ipcMain.handle(IPC.gitDiscard, (_e, id: unknown, p: unknown) => gitDiscard(projectPath(id), str(p)))
  ipcMain.handle(IPC.gitCommit, (_e, id: unknown, paths: unknown, message: unknown, push: unknown) =>
    gitCommit(projectPath(id), strList(paths), str(message), Boolean(push))
  )
  ipcMain.handle(IPC.gitSuggest, async (_e, id: unknown, paths: unknown) => {
    const cwd = projectPath(id)
    const diff = await diffForSuggestion(cwd, strList(paths))
    if (!diff.trim()) throw new Error('Nada para descrever: selecione arquivos com alterações.')
    return suggestCommitMessage(cwd, getConfig().claudeCommand, diff)
  })
  ipcMain.handle(IPC.testsLast, (_e, id: unknown) => lastTestResult(pid(id)))

  // Janela do navegador.
  ipcMain.on(IPC.browserOpen, (_e, url: unknown) => openBrowser(typeof url === 'string' && url ? url : undefined))
  ipcMain.handle(IPC.browserExtensions, () => getExtensionStatus())
  ipcMain.handle(IPC.cdpInfo, () => cdpAtStartup)

  // To-do por projeto.
  // Grafo: o renderer manda só o id; a pasta vem da configuração (nunca um caminho arbitrário).
  const graphCwd = (id: unknown): string | null => (typeof id === 'string' ? resolveProjectPath(getConfig().projectsDir, id) : null)
  ipcMain.handle(IPC.graphStatus, async (_e, id: unknown) => {
    if (typeof id !== 'string') return null
    // Durante a checagem do boot, não mostrar "não instalado" por engano.
    await codegraphAvailable().catch(() => false)
    return graphStatus(id)
  })
  ipcMain.handle(IPC.graphEnsure, (_e, id: unknown) => {
    const cwd = graphCwd(id)
    return cwd ? ensureIndex(id as string, cwd) : null
  })
  ipcMain.handle(IPC.graphReindex, (_e, id: unknown) => {
    const cwd = graphCwd(id)
    return cwd ? reindex(id as string, cwd) : null
  })
  ipcMain.handle(IPC.agentsScan, (_e, id: unknown) => scanAgents(graphCwd(id)))
  ipcMain.handle(IPC.agentsApply, (_e, id: unknown, paths: unknown) =>
    applyAgents(graphCwd(id), Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : [])
  )
  ipcMain.handle(IPC.agentsUndo, () => undoAgents())
  ipcMain.handle(IPC.agentsList, (_e, id: unknown) => listAgents(graphCwd(id)))
  ipcMain.handle(IPC.agentModels, async (_e, id: unknown) => {
    const newest = getNewestModels()
    return { items: await scanModels(graphCwd(id), newest), snoozedUntil: getModelSnooze(), newest }
  })
  ipcMain.handle(IPC.agentModelsApply, (_e, id: unknown, paths: unknown) =>
    applyModels(graphCwd(id), Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : [], getNewestModels())
  )
  ipcMain.handle(IPC.agentModelsSnooze, () => snoozeModelNotice())
  const noProject = { ok: false, error: { kind: 'no-remote', message: 'Projeto inválido' } } as const
  ipcMain.handle(IPC.prList, (_e, id: unknown) => {
    const cwd = graphCwd(id)
    return cwd ? listPullRequests(cwd) : noProject
  })
  ipcMain.handle(IPC.prDetail, (_e, id: unknown, n: unknown) => {
    const cwd = graphCwd(id)
    return cwd && Number.isInteger(n) ? pullRequestDetail(cwd, n as number) : noProject
  })
  // Obsidian: o renderer manda só o id; sem id válido vale o escopo de usuário.
  ipcMain.handle(IPC.obsidianStatus, (_e, id: unknown) => obsidianStatus(graphCwd(id)))
  ipcMain.on(IPC.obsidianOpen, () => openObsidian())
  ipcMain.handle(IPC.obsidianWaitReady, async (e, id: unknown, ms: unknown) => {
    const cwd = graphCwd(id)
    if (!cwd) return { connected: false }
    const r = await waitObsidianReady(cwd, ms)
    if (!e.sender.isDestroyed()) e.sender.send(IPC.obsidianChanged)
    return r
  })
  ipcMain.handle(IPC.githubSetToken, (_e, t: unknown) => setGithubToken(typeof t === 'string' && t.trim() ? t : null))
  ipcMain.handle(IPC.todosGet, (_e, id: unknown) => getTodos(id))
  const todosChanged = (projectId: unknown, source: TodosChange['source']): void =>
    sendMain(IPC.todosChanged, { projectId: String(projectId), source } satisfies TodosChange)
  ipcMain.handle(IPC.todosSet, (_e, id: unknown, items: unknown) => {
    const list = saveTodos(id, items)
    todosChanged(id, 'set')
    return list
  })
  ipcMain.handle(IPC.todosCounts, () => todoCounts())
  ipcMain.handle(IPC.todosAll, () => allTodos())
  ipcMain.handle(IPC.todosAdd, (_e, id: unknown, text: unknown) => {
    projectPath(id)
    const item = addTodo(id, text)
    if (item) todosChanged(id, 'op')
    return item
  })
  ipcMain.handle(IPC.todosToggle, (_e, id: unknown, todoId: unknown, done: unknown) => {
    const ok = setTodoDone(id, todoId, Boolean(done))
    if (ok) todosChanged(id, 'op')
    return ok
  })

  // Pomodoro.
  const idOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
  ipcMain.handle(IPC.pomodoroGet, () => pomodoroState())
  ipcMain.on(IPC.pomodoroStart, (_e, projectId: unknown, todoId: unknown) => focusStart(idOrNull(projectId), idOrNull(todoId)))
  ipcMain.on(IPC.pomodoroPause, () => focusPause())
  ipcMain.on(IPC.pomodoroResume, () => focusResume())
  ipcMain.on(IPC.pomodoroStop, () => focusStop())
  ipcMain.handle(IPC.pomodoroCounts, () => pomodoroCounts())

  // Captura rápida: projetos na ordem do último acesso.
  ipcMain.handle(IPC.captureInfo, async () => {
    const { lastOpened } = getInitialState()
    const projects = (await listProjects(getConfig().projectsDir))
      .map((p) => ({ id: p.id, name: p.name }))
      .sort((a, b) => (lastOpened[b.id] ?? 0) - (lastOpened[a.id] ?? 0))
    const active = getActiveProject()
    return { projects, suggested: projects.find((p) => p.id === active)?.id ?? projects[0]?.id ?? null }
  })
  ipcMain.on(IPC.captureOpen, () => openCapture())
  ipcMain.on(IPC.captureClose, () => closeCapture())
  ipcMain.handle(IPC.captureStatus, () => captureStatus())

  // Onde parei.
  ipcMain.handle(IPC.resumeNotesGet, () => getResumeNotes())
  ipcMain.handle(IPC.resumeNotesSet, (_e, id: unknown, text: unknown) => setResumeNote(id, text))

  // Relatório de tempo e resumo do dia.
  const day = (v: unknown): string => {
    if (!parseDay(v)) throw new Error('Data inválida')
    return v as string
  }
  ipcMain.handle(IPC.reportGet, (_e, from: unknown, to: unknown) => getReport(day(from), day(to)))
  ipcMain.handle(IPC.reportExport, async (e, from: unknown, to: unknown): Promise<SaveResult> => {
    const csv = reportCsv(getReport(day(from), day(to)))
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.SaveDialogOptions = {
      title: 'Exportar relatório de tempo',
      defaultPath: join(app.getPath('documents'), `tempo-${day(from)}-a-${day(to)}.csv`),
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return { ok: false, canceled: true, message: '' }
    try {
      await fs.writeFile(r.filePath, csv, 'utf8')
      return { ok: true, path: r.filePath }
    } catch (err) {
      return { ok: false, canceled: false, message: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle(IPC.dailyGet, (_e, d: unknown) => getDaily(day(d)))
  ipcMain.handle(IPC.dailySave, (_e, d: unknown) => saveDaily(day(d)))
  const fromBrowser = (handler: (...args: unknown[]) => void) => (e: Electron.IpcMainEvent, ...args: unknown[]) => {
    if (isBrowserWindow(e.sender)) handler(...args)
  }
  ipcMain.on(IPC.browserReady, (e) => onUiReady(e.sender))
  ipcMain.on(IPC.browserNewTab, fromBrowser((url) => newTab(typeof url === 'string' ? url : undefined)))
  ipcMain.on(IPC.browserCloseTab, fromBrowser((id) => closeTab(Number(id))))
  ipcMain.on(IPC.browserActivate, fromBrowser((id) => browserActivate(Number(id))))
  ipcMain.on(IPC.browserNavigate, fromBrowser((input) => browserNavigate(String(input ?? ''))))
  ipcMain.on(IPC.browserBack, fromBrowser(() => browserBack()))
  ipcMain.on(IPC.browserForward, fromBrowser(() => browserForward()))
  ipcMain.on(IPC.browserReload, fromBrowser(() => browserReload()))
  ipcMain.on(IPC.browserStop, fromBrowser(() => browserStop()))
  ipcMain.on(IPC.browserDevtools, fromBrowser(() => toggleDevtools()))
  ipcMain.on(IPC.browserOpenChrome, fromBrowser(() => openInChrome()))
  ipcMain.on(IPC.browserBackToCockpit, fromBrowser(() => backToCockpit()))
  ipcMain.on(IPC.browserOverlay, fromBrowser((open) => setOverlay(Boolean(open))))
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

  app.whenReady().then(async () => {
    app.setAppUserModelId('dev.cockpit')
    registerIpc()
    // Antes da janela: o arquivo de hooks precisa existir quando a primeira sessão do Claude abrir.
    // Modelo mais novo visto numa sessão → o renderer reconfere os agentes.
    onModelSeen((model) => {
      if (noteModelSeen(model) && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.agentModelsChanged)
    })
    onLimitsChanged((l) => sendMain(IPC.claudeLimitsChanged, l))
    watchStatuses(() => sendMain(IPC.securityChanged))
    await startClaudeHooks((s) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.claudeState, s)
    }).catch(() => undefined)
    // Só grava o JSON MCP do grafo; a checagem do CLI segue em segundo plano.
    await initCodegraph((s) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.graphChanged, s)
    }).catch(() => undefined)
    startTimeTracking((s) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.timeChanged, s)
    })
    startPomodoro({ changed: (s) => sendMain(IPC.pomodoroChanged, s), notify: showNotification })
    startDocker((s) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.dockerChanged, s)
    })
    configureBrowser({
      preload: join(__dirname, '../preload/browser.js'),
      loadUi: (w) => {
        if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) void w.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/browser.html`)
        else void w.loadFile(join(__dirname, '../renderer/browser.html'))
      },
      mainWindow: () => mainWindow,
      cdp: cdpAtStartup
    })
    initCapture({
      preload: join(__dirname, '../preload/index.js'),
      loadUi: (w) => {
        if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) void w.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/capture.html`)
        else void w.loadFile(join(__dirname, '../renderer/capture.html'))
      }
    })
    void loadExtensions(getConfig().extensions)
    void startVault(getConfig().vaultDir, (change) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.vaultChanged, change)
    })
    createWindow()
    // Sem bloquear a janela: o MCP do vault sobe com o Obsidian.
    void openObsidianAtStartup().catch(() => undefined)
    // Reabre o navegador se ele estava aberto quando o app fechou.
    const lastBrowser = wasOpenLastTime()
    if (lastBrowser) mainWindow?.once('ready-to-show', () => openBrowser(undefined, lastBrowser))
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('before-quit', () => {
    markQuitting()
    stopTimeTracking()
    stopPomodoroClock()
    stopDocker()
    stopClaudeHooks()
    void stopVault()
    void closeProjectDocs()
    cancelCreate()
    cancelClone()
    killAll()
  })
  app.on('will-quit', () => stopCapture())
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
