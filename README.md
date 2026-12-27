<p align="center">
  <img src="build/icon.png" width="96" alt="Dev Cockpit icon" />
</p>

<h1 align="center">DEV//COCKPIT</h1>

<p align="center">
  A dedicated desktop development environment for Windows: Claude Code in the terminal,
  your Docker containers, your Obsidian vault, a browser of its own and all your projects in one window.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/BrunoFurlanetto/dev-cockpit?style=flat-square&labelColor=0B1016&color=5EE1F0" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/version-1.10.0-5EE1F0?style=flat-square&labelColor=0B1016" alt="Version 1.10.0" />
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-5EE1F0?style=flat-square&labelColor=0B1016" alt="Platform: Windows 10 | 11" />
  <a href="https://github.com/BrunoFurlanetto/dev-cockpit/commits/main"><img src="https://img.shields.io/github/last-commit/BrunoFurlanetto/dev-cockpit?style=flat-square&labelColor=0B1016&color=5EE1F0" alt="Last commit" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Electron-45-47848F?style=flat-square&logo=electron&logoColor=white&labelColor=0B1016" alt="Electron 45" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=61DAFB&labelColor=0B1016" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white&labelColor=0B1016" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/Claude%20Code-ready-D97757?style=flat-square&logo=claude&logoColor=D97757&labelColor=0B1016" alt="Claude Code ready" />
</p>

---

## Features

- **Project home** — every subfolder of your projects folder becomes a card with description, detected stack, git branch, Docker status, linked vault notes, hours this week, last access and what is waiting for you (specs to approve, critical findings, exposed secrets). Pin the projects you are working on; filter by recent, Docker, vault notes or tag.
- **Clone from GitHub** — `+ clonar` on the project home takes just the repository link (HTTPS, SSH or any page inside the repo), clones it into your projects folder with progress and cancel, and opens it in a tab. Private repositories use the GitHub login already saved in Git Credential Manager.
- **New project interview** — `+ novo projeto` creates the folder and opens a Claude session with the `iniciar-projeto` skill. A six-phase sheet beside the terminal follows the draft saved in your vault; stop halfway and resume from the home card.
- **Features (spec-driven development)** — the project's specs from the vault, grouped by what needs you: goal, current stage (recorded by the orchestrator in `etapa.md`, inferred from the vault files when missing), acceptance criteria with test coverage, and links to the notes. **Approve spec** runs your own `checar-cobertura.py`, which records the date and a hash; if the spec changes later, the approval drops and Implement with Claude is blocked until you approve again.
- **Security** — findings from the feature security reports plus secrets found in the git history (gitleaks), with severity and state. Test the commit protection, scan the history, send a finding to Claude, or mark a secret as revoked or false positive (appended to a local `situacao-achados.tsv` shared with your agents). Secret values are never shown: only file, line, commit and type.
- **Claude usage limit** — the 5-hour and 7-day plan usage in the title bar, reported by your Claude Code sessions. Hidden when you already have your own `statusLine`.
- **New GitHub repository** — `+ repositório` on the project home (or the palette) asks for a name and public/private, creates the repository in your GitHub account with a README, clones it and opens it in a tab. It checks the name and your projects folder before calling GitHub; if the clone fails, it gives you the repository link and a retry instead of deleting anything. Uses the same GitHub login as the pull request panel (needs the `repo` scope, or `public_repo` for public repositories).
- **Terminal** — xterm.js + node-pty with several sessions per project (Claude Code and PowerShell), always started in the project folder. Each Claude tab gets its own session id, so "continue conversation" resumes *that* tab's conversation after a restart.
- **Commands** — detected from `manage.py`, `package.json` scripts, `Makefile` targets and `docker-compose.yml`, plus your own custom commands. Each runs in its own tab with running/stopped state; when a dev server starts listening, the cockpit offers to open the URL.
- **SSH servers** — an `ssh` button in the terminal bar keeps a list of servers per project (name, user, host, port) and opens each connection in its own tab. The password is optional: it is encrypted with Windows DPAPI (`safeStorage`), never reaches the UI and is typed by the cockpit at the first `ssh` password prompt only. If system encryption is unavailable the password is not saved; an SSH key (or ssh-agent) remains the most secure option.
- **Docker** — the containers of the current project (matched by Compose labels) with status, ports, CPU, memory, start/stop/restart, live logs and `compose up/down`.
- **Vault** — the project's plans in progress on top (notes linked to the project by `projeto:` in the frontmatter or a mention, with `status: em-planejamento`, archive folders left out), then the vault file tree, search, rendered notes with wikilinks, tags and clickable checklists, live reload and "open in Obsidian". A **Vault | Projeto** switch shows the project folder's own `.md` files instead (README, `docs/`, specs, security reports, `.claude/` and `.github/`; `node_modules`, builds and other dot-folders left out), read-only, with search, live reload and relative links between files.
- **Agent picker** — pick one of your Claude Code agents (`~/.claude/agents` and the project's `.claude/agents`) for a new tab, so the whole session runs as it (`claude --agent`, kept when the tab is resumed), or mention an agent in the next message (`@"name (agent)"`) so Claude hands just that task to it. Also available in the Implement with Claude dialog.
- **Outdated agent models** — a bar at the top flags agents pinned to an older Opus or Sonnet model ID. Review the list, pick which ones switch `model:` to the family alias (`opus` / `sonnet`, which always tracks the newest), with a backup and undo, or hide the warning for 7 days. The newest version starts from a built-in baseline and is updated from the model seen in your sessions.
- **Implement with Claude** — turns a vault note into an editable prompt (plan first or implement directly), sends it to a new or existing Claude session (optionally as an agent) and keeps a per-note history.
- **"Claude is waiting for you"** — Claude Code hooks tell the cockpit when a session finishes or asks for approval: amber dot on the project tab, `AGUARDANDO` badge on the terminal tab and an optional Windows notification.
- **Git review** — changed files with include/exclude, unified or side-by-side diff, discard (new files go to the Recycle Bin), commit or commit and push, a commit message suggested by `claude -p`, the last test result and "ask for changes" sent to the Claude session.
- **Browser window** — a separate window (move it to your second monitor) where links clicked in the cockpit (terminal, vault, PRs) open by default — including links in Claude Code tabs, with a plain click or Ctrl+click, while text selection stays with Claude Code (switch back to the system browser in Settings), with tabs, DevTools docked at the bottom, an isolated profile, "open in Chrome", unpacked Chrome extensions and optional Chrome DevTools Protocol access so Claude Code can drive it through the Playwright MCP.
- **To-do per project** — next to Docker in the bottom panel: add, complete, edit, reorder by dragging.
- **Pomodoro** — a timer in the title bar, optionally tied to a to-do item, with finished pomodoros counted per task. It keeps running with the window minimized and survives a restart. While you focus, "Claude finished" notifications wait for the break; approval requests always come through.
- **Quick capture** — a global shortcut opens a one-line window over any program to drop a task into a project.
- **Where I left off** — an optional note when you close a project, shown at the top when you open it again.
- **My day** — pending tasks from every project in one list, plus a summary of any day (time, pomodoros, finished tasks, commits) to copy as Markdown or save to your vault.
- **Time report** — hours per day and per project, by week or month, with CSV export.
- **Command palette** (`Ctrl K`) — fuzzy search over project commands, projects (`@`), vault notes (`#`) and app actions.
- **Session restore** — open tabs, terminals, panel layout per project, window positions (multi-monitor aware) and the browser tabs come back when you reopen the app.
- **Time tracking** — counts time while a project tab is active and the window is focused, pausing after 5 minutes without input.

The interface is in Brazilian Portuguese.

## Requirements

- Windows 10/11 (x64)
- [Node.js](https://nodejs.org) 22 or newer (to build from source)
- [Claude Code](https://code.claude.com) CLI available as `claude` (configurable)
- Optional: [Docker Desktop](https://www.docker.com/products/docker-desktop/), [Obsidian](https://obsidian.md), Git and Google Chrome

## Getting started

```powershell
git clone https://github.com/BrunoFurlanetto/dev-cockpit.git
cd dev-cockpit
npm install
npm run dev
```

If `npm install` does not download the Electron binary, run:

```powershell
node node_modules/electron/install.js
```

On first run the cockpit asks for your projects folder, your Obsidian vault folder (optional) and the Claude Code command. Everything can be changed later in **Settings** (`Ctrl ,`).

## Building the installer

```powershell
npm run dist
```

This creates `dist/Dev-Cockpit-Setup-<version>.exe`, a per-user NSIS installer (no administrator rights needed). `npm run dist:dir` builds only the unpacked app in `dist/win-unpacked`. The installer is not code-signed, so Windows SmartScreen shows a warning on first run.

To regenerate the icon (`build/icon.ico` and `build/icon.png`) from the logo:

```powershell
npm run icon
```

## Keyboard shortcuts

All of them can be changed in **Settings → Atalhos**.

| Action | Default |
| --- | --- |
| Command palette | `Ctrl K` |
| Git review | `Ctrl Shift G` |
| Browser window | `Ctrl Shift B` |
| New Claude session | `Ctrl Shift N` |
| Next / previous tab | `Ctrl Tab` / `Ctrl Shift Tab` |
| Settings | `Ctrl ,` |
| Start / pause focus | `Ctrl Shift P` |
| Quick capture (works in any program) | `Ctrl Alt N` |

Inside the browser window: `Ctrl T` new tab, `Ctrl W` close tab, `Ctrl L` address bar, `Ctrl R`/`F5` reload, `F12` DevTools, `Alt ←/→` back/forward.

## Letting Claude Code control the browser

1. In **Settings → Navegador**, enable the Chrome DevTools Protocol (port `9333` by default, listening on `127.0.0.1` only) and restart the cockpit.
2. Add the Playwright MCP to Claude Code pointing at that port (the settings screen has a copy button for this snippet):

```json
{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": ["@playwright/mcp@latest", "--cdp-endpoint", "http://127.0.0.1:9333"]
    }
  }
}
```

The browser window footer shows when a client is connected.

> **Warning:** Electron exposes *every* window of the app over CDP, including the main cockpit window, not only the browser tabs. A connected client can read and click the cockpit interface. That is why this option is off by default.

## Privacy and security

- No telemetry and no external services: everything stays on your machine.
- The renderer only talks to the main process through a typed IPC bridge (`contextIsolation: true`, `nodeIntegration: false`, sandboxed). Commands are resolved by id in the main process; the UI never sends free-form shell commands.
- `.env` files and private keys are never displayed in the git review nor sent to Claude.
- Vault notes are rendered as React elements (no `innerHTML`); HTML inside a note is shown as text.
- Local endpoints (Claude Code hooks, CDP) listen on `127.0.0.1` only; the hooks endpoint requires a per-run token.
- SSH passwords are encrypted with DPAPI in a separate file (`ssh-secrets.bin`), never sent to the renderer nor shown on screen, and are typed once at the first prompt; a rejected password is never retried. Host and user are validated so they cannot inject PowerShell syntax or `ssh` options.
- Claude Code hooks are loaded with `claude --settings <file>`: your `~/.claude/settings.json` and the projects' `.claude/` folders are never modified.
- Destructive actions (discard a file, close a project with running sessions, remove a custom command) ask for confirmation.

Settings, session, layouts, time, to-dos, pomodoros, notes, prompt history and SSH servers are stored in `%APPDATA%\dev-cockpit`.

## Tech stack

Electron · electron-vite · React · TypeScript · xterm.js · node-pty (`@lydell/node-pty`) · dockerode · unified/remark · chokidar · electron-store · electron-builder

## Project structure

```
src/
  main/        Main process: config, state, projects, pty, docker, vault, git,
               commands, Claude Code hooks, tests, time tracking, browser window, ssh
  preload/     Typed contextBridge APIs (main window and browser window)
  renderer/    React UI (main window and browser window)
  shared/      Types, IPC channels and shortcut definitions shared by all processes
docs/          Specification (SPEC.md) and the HTML mockups of each screen
scripts/       Icon generator
build/         Installer resources (icon)
```

## License

[MIT](LICENSE) © 2026 Bruno Furlanetto
