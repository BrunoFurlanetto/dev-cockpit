/** Notificações seguradas durante o foco: guarda, descarta as que perderam o sentido e junta numa só. */

export interface HeldNotice {
  /** Nome do projeto (para o resumo). */
  project: string
  title: string
  body: string
  /** `projeto::sessão`: uma por sessão. */
  tag: string
}

export class FocusGate {
  private held = new Map<string, HeldNotice>()

  hold(n: HeldNotice): void {
    this.held.delete(n.tag)
    this.held.set(n.tag, n)
  }

  /** Esvazia e devolve só as que ainda valem. */
  release(stillWaiting: (tag: string) => boolean): HeldNotice[] {
    const list = [...this.held.values()].filter((n) => stillWaiting(n.tag))
    this.held.clear()
    return list
  }
}

/** "SGO, Crivo (2)" */
export function heldProjects(list: HeldNotice[]): string {
  const count = new Map<string, number>()
  for (const n of list) count.set(n.project, (count.get(n.project) ?? 0) + 1)
  return [...count].map(([p, n]) => (n > 1 ? `${p} (${n})` : p)).join(', ')
}

export function mergeHeld(list: HeldNotice[]): { title: string; body: string; tag: string } | null {
  if (list.length === 0) return null
  if (list.length === 1) return { title: list[0].title, body: list[0].body, tag: list[0].tag }
  return { title: `${list.length} sessões do Claude esperando você`, body: heldProjects(list), tag: list[list.length - 1].tag }
}
