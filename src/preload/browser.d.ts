import type { CockpitBrowserApi } from '../shared/ipc'

declare global {
  interface Window {
    cockpitBrowser: CockpitBrowserApi
  }
}

export {}
