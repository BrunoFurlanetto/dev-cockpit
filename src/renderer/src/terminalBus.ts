// Distribui os eventos de pty (um único listener IPC) para cada terminal.
// Dados que chegam antes do terminal se registrar ficam em buffer.

type DataHandler = (data: string) => void
type ExitHandler = (exitCode: number) => void

const dataHandlers = new Map<string, DataHandler>()
const exitHandlers = new Map<string, ExitHandler>()
const pendingData = new Map<string, string[]>()
const pendingExit = new Map<string, number>()

let initialized = false

function init(): void {
  if (initialized) return
  initialized = true
  window.cockpit.pty.onData((id, data) => {
    const h = dataHandlers.get(id)
    if (h) h(data)
    else {
      const buf = pendingData.get(id) ?? []
      buf.push(data)
      pendingData.set(id, buf)
    }
  })
  window.cockpit.pty.onExit(({ id, exitCode }) => {
    const h = exitHandlers.get(id)
    if (h) h(exitCode)
    else pendingExit.set(id, exitCode)
  })
}

export function attachSession(id: string, onData: DataHandler, onExit: ExitHandler): () => void {
  init()
  dataHandlers.set(id, onData)
  exitHandlers.set(id, onExit)
  const buf = pendingData.get(id)
  if (buf) {
    pendingData.delete(id)
    for (const chunk of buf) onData(chunk)
  }
  if (pendingExit.has(id)) {
    const code = pendingExit.get(id)!
    pendingExit.delete(id)
    onExit(code)
  }
  return () => {
    dataHandlers.delete(id)
    exitHandlers.delete(id)
    pendingData.delete(id)
    pendingExit.delete(id)
  }
}

/** Garante o listener global antes de criar a primeira sessão. */
export function ensureTerminalBus(): void {
  init()
}
