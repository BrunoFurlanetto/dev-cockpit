import { useEffect, useRef } from 'react'
import { Terminal, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { SearchAddon } from '@xterm/addon-search'
import type { CommandId, PtyCreated, SessionKind } from '@shared/ipc'
import { attachSession, ensureTerminalBus } from '../terminalBus'
import { isUserKeystroke } from '../finalize'

interface Props {
  projectId: string
  kind: SessionKind
  continueConversation?: boolean
  claudeSessionId?: string
  resume?: boolean
  commandId?: CommandId
  /** Só Claude: agente da sessão (`--agent`). */
  agent?: string
  /** Muda para devolver o foco ao terminal (ex.: depois de inserir uma menção). */
  focusNonce?: number
  visible: boolean
  accent: string
  /** '' = JetBrains Mono embutida. */
  fontFamily: string
  fontSize: number
  onCreated: (info: PtyCreated) => void
  onExit: (exitCode: number) => void
  onError: (message: string) => void
  /** O usuário digitou no terminal (não conta texto colado pelo cockpit). */
  onUserInput?: () => void
}

// Nerd Fonts instaladas entram como reserva para os glifos de prompts (oh-my-posh, starship).
const FALLBACKS =
  "'Symbols Nerd Font Mono', 'CaskaydiaMono Nerd Font Mono', 'CaskaydiaMono Nerd Font', 'CaskaydiaCove Nerd Font Mono', 'JetBrainsMono Nerd Font Mono', 'MesloLGS Nerd Font Mono', 'MesloLGS NF', 'Hack Nerd Font Mono', 'FiraCode Nerd Font Mono', ui-monospace, monospace"

/** Fonte escolhida (ou a JetBrains Mono embutida) + reservas. */
export function fontStack(family: string): string {
  const custom = family.trim().replace(/['"\\]/g, '')
  return `${custom ? `'${custom}', ` : ''}'JetBrains Mono', ${FALLBACKS}`
}

function themeFor(accent: string): ITheme {
  return {
    background: '#0C1218',
    foreground: '#C5D2DC',
    cursor: accent,
    cursorAccent: '#0C1218',
    selectionBackground: accent + '40',
    black: '#131B24',
    red: '#F87171',
    green: '#4ADE80',
    yellow: '#F5B547',
    blue: '#8B9CFF',
    magenta: '#D69CFF',
    cyan: '#5EE1F0',
    white: '#C5D2DC',
    brightBlack: '#56677A',
    brightRed: '#FCA5A5',
    brightGreen: '#86EFAC',
    brightYellow: '#FACC7A',
    brightBlue: '#B4BFFF',
    brightMagenta: '#E5C2FF',
    brightCyan: '#A5F0F8',
    brightWhite: '#F1F6F9'
  }
}

export function TerminalPane({ projectId, kind, continueConversation, claudeSessionId, resume, commandId, agent, focusNonce, visible, accent, fontFamily, fontSize, onCreated, onExit, onError, onUserInput }: Props): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const ptyIdRef = useRef<string | null>(null)
  const kindRef = useRef(kind)
  kindRef.current = kind
  // Callbacks mais recentes, sem recriar o terminal.
  const cbRef = useRef({ onCreated, onExit, onError, onUserInput })
  cbRef.current = { onCreated, onExit, onError, onUserInput }

  // Cria o terminal e o pty uma única vez por sessão.
  useEffect(() => {
    const host = hostRef.current!
    ensureTerminalBus()

    // Mouse sobre um link (texto ou OSC 8). Ver stripLinkCtrl.
    let overLink = false
    const term = new Terminal({
      fontFamily: fontStack(fontFamily),
      fontSize,
      lineHeight: 1.35,
      cursorBlink: true,
      cursorStyle: 'bar',
      allowProposedApi: true,
      // Links OSC 8 (hyperlinks que o Claude Code e outros programas emitem): mesmo destino dos links de texto.
      linkHandler: {
        activate: (_e, uri) => window.cockpit.shell.openExternal(uri),
        hover: () => (overLink = true),
        leave: () => (overLink = false)
      },
      scrollback: 10_000,
      theme: themeFor(accent)
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(
      new WebLinksAddon((_e, uri) => window.cockpit.shell.openExternal(uri), {
        hover: () => (overLink = true),
        leave: () => (overLink = false)
      })
    )
    term.loadAddon(new SearchAddon())
    term.open(host)
    // Digitação real do usuário (cancela a finalização): teclas e colar, nunca respostas automáticas do terminal.
    const onHostKey = (e: KeyboardEvent): void => {
      if (isUserKeystroke(e, term.hasSelection())) cbRef.current.onUserInput?.()
    }
    const onHostPaste = (): void => cbRef.current.onUserInput?.()
    host.addEventListener('keydown', onHostKey)
    host.addEventListener('paste', onHostPaste)
    // Ctrl+clique num link: com o mouse capturado (Claude Code em tela cheia) o app recebe o clique
    // com Ctrl e abre a URL no navegador do sistema. Sobre um link, o clique segue sem Ctrl: o app
    // não abre nada e o link abre pelo handler do cockpit. Fora de links nada muda (seleção, Ctrl+clique
    // em caminhos de arquivo etc. continuam com o app).
    const stripLinkCtrl = (e: MouseEvent): void => {
      if (!overLink || !e.isTrusted || e.button !== 0 || !(e.ctrlKey || e.metaKey)) return
      e.stopImmediatePropagation()
      e.preventDefault()
      e.target?.dispatchEvent(
        new MouseEvent(e.type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
          detail: e.detail,
          screenX: e.screenX,
          screenY: e.screenY,
          clientX: e.clientX,
          clientY: e.clientY,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
          ctrlKey: false,
          metaKey: false,
          button: e.button,
          buttons: e.buttons
        })
      )
    }
    const MOUSE_EVENTS = ['mousedown', 'mouseup', 'click'] as const
    for (const t of MOUSE_EVENTS) host.addEventListener(t, stripLinkCtrl, true)
    termRef.current = term
    fitRef.current = fit

    // Ctrl+C copia quando há seleção; Ctrl+V cola (deixa o navegador disparar o evento paste).
    term.attachCustomKeyEventHandler((e) => {
      // Shift+Enter nas abas do Claude: o xterm mandaria "\r" (enviar). O Claude Code
      // entende ESC + "\r" (o mesmo que Alt+Enter) como quebra de linha no prompt.
      // Bloqueia keydown e keypress (o keypress do Enter também geraria um "\r").
      if (kindRef.current === 'claude' && e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (e.type === 'keydown' && ptyIdRef.current) window.cockpit.pty.write(ptyIdRef.current, '\x1b\r')
        return false
      }
      if (e.type !== 'keydown') return true
      const key = e.key.toLowerCase()
      if (e.ctrlKey && !e.altKey && key === 'c' && (e.shiftKey || term.hasSelection())) {
        const sel = term.getSelection()
        if (sel) void navigator.clipboard.writeText(sel)
        term.clearSelection()
        return false
      }
      if (e.ctrlKey && !e.altKey && key === 'v') return false
      return true
    })

    const safeFit = (): void => {
      if (host.offsetWidth > 0 && host.offsetHeight > 0) {
        try {
          fit.fit()
        } catch {
          /* ainda sem dimensões */
        }
      }
    }
    safeFit()

    let disposed = false
    let detach: (() => void) | null = null

    window.cockpit.pty
      .create({ projectId, kind, cols: term.cols, rows: term.rows, continueConversation, claudeSessionId, resume, commandId, agent })
      .then((info) => {
        if (disposed) {
          window.cockpit.pty.kill(info.id)
          return
        }
        ptyIdRef.current = info.id
        detach = attachSession(
          info.id,
          (data) => term.write(data),
          (code) => {
            term.write(`\r\n\x1b[38;2;86;103;122m[processo encerrado · código ${code}]\x1b[0m\r\n`)
            ptyIdRef.current = null
            cbRef.current.onExit(code)
          }
        )
        term.onData((data) => {
          if (ptyIdRef.current) window.cockpit.pty.write(ptyIdRef.current, data)
        })
        term.onResize(({ cols, rows }) => {
          if (ptyIdRef.current) window.cockpit.pty.resize(ptyIdRef.current, cols, rows)
        })
        // Garante que o pty tenha o tamanho final (o painel pode ter mudado no meio).
        safeFit()
        window.cockpit.pty.resize(info.id, term.cols, term.rows)
        cbRef.current.onCreated(info)
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err)
        term.write(`\x1b[31mNão foi possível iniciar o terminal: ${msg}\x1b[0m\r\n`)
        cbRef.current.onError(msg)
      })

    const ro = new ResizeObserver(() => safeFit())
    ro.observe(host)

    return () => {
      disposed = true
      ro.disconnect()
      host.removeEventListener('keydown', onHostKey)
      host.removeEventListener('paste', onHostPaste)
      for (const t of MOUSE_EVENTS) host.removeEventListener(t, stripLinkCtrl, true)
      detach?.()
      if (ptyIdRef.current) window.cockpit.pty.kill(ptyIdRef.current)
      ptyIdRef.current = null
      term.dispose()
      termRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Ao ficar visível: reajusta e foca.
  useEffect(() => {
    if (!visible) return
    const raf = requestAnimationFrame(() => {
      const host = hostRef.current
      if (host && host.offsetWidth > 0) {
        try {
          fitRef.current?.fit()
        } catch {
          /* ignore */
        }
      }
      termRef.current?.focus()
    })
    return () => cancelAnimationFrame(raf)
  }, [visible])

  useEffect(() => {
    if (focusNonce) termRef.current?.focus()
  }, [focusNonce])

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = themeFor(accent)
  }, [accent])

  // Fonte e tamanho mudam ao vivo; o terminal se reajusta (cols/rows → pty).
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    term.options.fontFamily = fontStack(fontFamily)
    term.options.fontSize = fontSize
    const host = hostRef.current
    if (host && host.offsetWidth > 0) {
      try {
        fitRef.current?.fit()
      } catch {
        /* ignore */
      }
    }
  }, [fontFamily, fontSize])

  return <div className="terminal-host" ref={hostRef} hidden={!visible} />
}
