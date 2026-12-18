import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  IPC,
  type CloneProgress,
  type CockpitApi,
  type DockerLogLine,
  type DockerSummary,
  type PtyExit,
  type TimeSummary,
  type VaultChange,
  type DocsChange,
  type ClaudeSessionState,
  type GraphStatus,
  type TestResult
} from '@shared/ipc'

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
    list: () => ipcRenderer.invoke(IPC.projectsList),
    clone: (link) => ipcRenderer.invoke(IPC.projectsClone, link),
    cancelClone: () => ipcRenderer.send(IPC.projectsCloneCancel),
    onCloneProgress: (cb) => subscribe<[CloneProgress]>(IPC.projectsCloneProgress, cb),
    createRepo: (name, isPrivate) => ipcRenderer.invoke(IPC.projectsCreateRepo, name, isPrivate)
  },
  pty: {
    create: (opts) => ipcRenderer.invoke(IPC.ptyCreate, opts),
    write: (id, data) => ipcRenderer.send(IPC.ptyWrite, id, data),
    resize: (id, cols, rows) => ipcRenderer.send(IPC.ptyResize, id, cols, rows),
    kill: (id) => ipcRenderer.send(IPC.ptyKill, id),
    onData: (cb) => subscribe<[string, string]>(IPC.ptyData, cb),
    onExit: (cb) => subscribe<[PtyExit]>(IPC.ptyExit, cb),
    onUrl: (cb) => subscribe<[string, string]>(IPC.ptyUrl, cb)
  },
  window: {
    minimize: () => ipcRenderer.send(IPC.windowMinimize),
    toggleMaximize: () => ipcRenderer.send(IPC.windowToggleMaximize),
    close: () => ipcRenderer.send(IPC.windowClose),
    onMaximizedChanged: (cb) => subscribe<[boolean]>(IPC.windowMaximizedChanged, cb)
  },
  shell: {
    openExternal: (url) => ipcRenderer.send(IPC.shellOpenExternal, url)
  },
  state: {
    initial: () => ipcRenderer.invoke(IPC.stateInitial),
    saveSession: (session) => ipcRenderer.send(IPC.sessionSave, session),
    clearSession: () => ipcRenderer.send(IPC.sessionClear),
    setPinned: (id, pinned) => ipcRenderer.invoke(IPC.projectsSetPinned, id, pinned),
    touch: (id) => ipcRenderer.invoke(IPC.projectsTouch, id),
    setLayout: (id, layout) => ipcRenderer.send(IPC.layoutSet, id, layout)
  },
  time: {
    setActive: (id) => ipcRenderer.send(IPC.timeSetActive, id),
    activity: () => ipcRenderer.send(IPC.timeActivity),
    get: () => ipcRenderer.invoke(IPC.timeGet),
    onChanged: (cb) => subscribe<[TimeSummary]>(IPC.timeChanged, cb)
  },
  docker: {
    summary: () => ipcRenderer.invoke(IPC.dockerSummary),
    onChanged: (cb) => subscribe<[DockerSummary]>(IPC.dockerChanged, cb),
    containers: (id) => ipcRenderer.invoke(IPC.dockerContainers, id),
    stats: (id) => ipcRenderer.invoke(IPC.dockerStats, id),
    action: (id, containerId, action) => ipcRenderer.invoke(IPC.dockerAction, id, containerId, action),
    subscribeLogs: (id) => ipcRenderer.send(IPC.dockerLogsSubscribe, id),
    unsubscribeLogs: (id) => ipcRenderer.send(IPC.dockerLogsUnsubscribe, id),
    onLogs: (cb) => subscribe<[string, DockerLogLine[]]>(IPC.dockerLogs, cb),
    startDesktop: () => ipcRenderer.invoke(IPC.dockerStartDesktop)
  },
  commands: {
    list: (id) => ipcRenderer.invoke(IPC.commandsList, id),
    addCustom: (id, label, command) => ipcRenderer.invoke(IPC.commandsAddCustom, id, label, command),
    removeCustom: (id, commandId) => ipcRenderer.invoke(IPC.commandsRemoveCustom, id, commandId)
  },
  ssh: {
    list: (id) => ipcRenderer.invoke(IPC.sshList, id),
    save: (id, server, password) => ipcRenderer.invoke(IPC.sshSave, id, server, password),
    remove: (id, serverId) => ipcRenderer.invoke(IPC.sshRemove, id, serverId)
  },
  vault: {
    index: () => ipcRenderer.invoke(IPC.vaultIndex),
    note: (path) => ipcRenderer.invoke(IPC.vaultNote, path),
    search: (query) => ipcRenderer.invoke(IPC.vaultSearch, query),
    projectNotes: (id) => ipcRenderer.invoke(IPC.vaultProjectNotes, id),
    summary: () => ipcRenderer.invoke(IPC.vaultSummary),
    onChanged: (cb) => subscribe<[VaultChange]>(IPC.vaultChanged, cb),
    openInObsidian: (path) => ipcRenderer.send(IPC.vaultOpenObsidian, path),
    toggleTask: (path, line, checked) => ipcRenderer.invoke(IPC.vaultToggleTask, path, line, checked)
  },
  docs: {
    index: (id) => ipcRenderer.invoke(IPC.docsIndex, id),
    note: (id, path) => ipcRenderer.invoke(IPC.docsNote, id, path),
    search: (id, query) => ipcRenderer.invoke(IPC.docsSearch, id, query),
    onChanged: (cb) => subscribe<[DocsChange]>(IPC.docsChanged, cb)
  },
  claude: {
    states: () => ipcRenderer.invoke(IPC.claudeStates),
    onState: (cb) => subscribe<[ClaudeSessionState]>(IPC.claudeState, cb)
  },
  notify: {
    show: (title, body, tag) => ipcRenderer.send(IPC.notifyShow, title, body, tag),
    onClick: (cb) => subscribe<[string]>(IPC.notifyClick, cb)
  },
  prompts: {
    history: (notePath) => ipcRenderer.invoke(IPC.promptHistory, notePath),
    save: (notePath, entry) => ipcRenderer.invoke(IPC.promptSave, notePath, entry)
  },
  git: {
    status: (id) => ipcRenderer.invoke(IPC.gitStatus, id),
    diff: (id, path) => ipcRenderer.invoke(IPC.gitDiff, id, path),
    discard: (id, path) => ipcRenderer.invoke(IPC.gitDiscard, id, path),
    commit: (id, paths, message, push) => ipcRenderer.invoke(IPC.gitCommit, id, paths, message, push),
    suggest: (id, paths) => ipcRenderer.invoke(IPC.gitSuggest, id, paths)
  },
  tests: {
    last: (id) => ipcRenderer.invoke(IPC.testsLast, id),
    onChanged: (cb) => subscribe<[string, TestResult]>(IPC.testsChanged, cb)
  },
  todos: {
    get: (id) => ipcRenderer.invoke(IPC.todosGet, id),
    set: (id, items) => ipcRenderer.invoke(IPC.todosSet, id, items),
    counts: () => ipcRenderer.invoke(IPC.todosCounts)
  },
  graph: {
    status: (id) => ipcRenderer.invoke(IPC.graphStatus, id),
    ensure: (id) => ipcRenderer.invoke(IPC.graphEnsure, id),
    reindex: (id) => ipcRenderer.invoke(IPC.graphReindex, id),
    onChanged: (cb) => subscribe<[GraphStatus]>(IPC.graphChanged, cb)
  },
  obsidian: {
    status: (id) => ipcRenderer.invoke(IPC.obsidianStatus, id),
    open: () => ipcRenderer.send(IPC.obsidianOpen),
    waitReady: (id, ms) => ipcRenderer.invoke(IPC.obsidianWaitReady, id, ms),
    onChanged: (cb) => subscribe<[]>(IPC.obsidianChanged, cb)
  },
  agents: {
    scan: (id) => ipcRenderer.invoke(IPC.agentsScan, id),
    apply: (id, paths) => ipcRenderer.invoke(IPC.agentsApply, id, paths),
    undo: () => ipcRenderer.invoke(IPC.agentsUndo),
    list: (id) => ipcRenderer.invoke(IPC.agentsList, id),
    models: (id) => ipcRenderer.invoke(IPC.agentModels, id),
    applyModels: (id, paths) => ipcRenderer.invoke(IPC.agentModelsApply, id, paths),
    snoozeModels: () => ipcRenderer.invoke(IPC.agentModelsSnooze),
    onModelsChanged: (cb) => subscribe<[]>(IPC.agentModelsChanged, cb)
  },
  prs: {
    list: (id) => ipcRenderer.invoke(IPC.prList, id),
    detail: (id, n) => ipcRenderer.invoke(IPC.prDetail, id, n),
    setToken: (t) => ipcRenderer.invoke(IPC.githubSetToken, t)
  },
  browser: {
    open: (url) => ipcRenderer.send(IPC.browserOpen, url),
    extensions: () => ipcRenderer.invoke(IPC.browserExtensions),
    cdpInfo: () => ipcRenderer.invoke(IPC.cdpInfo)
  }
}

contextBridge.exposeInMainWorld('cockpit', api)
