import type { VaultLink } from '@shared/sdd'

interface Props {
  projectId: string
  link: VaultLink
  onChanged: () => void
}

/** De qual pasta do vault a tela lê, com troca quando a ligação não vem do CLAUDE.md. */
export function VaultLinkBar({ projectId, link, onChanged }: Props): React.JSX.Element {
  if (link.source === 'file')
    return (
      <span className="sdd-source" title="Definido no CLAUDE.md do projeto">
        lido do vault · {link.folder}
      </span>
    )
  return (
    <label className="sdd-source">
      {link.folder ? 'lido do vault ·' : 'pasta no vault:'}
      <select
        className="agent-select"
        aria-label="Pasta do projeto no vault"
        title={link.source === 'name' ? 'Ligada por ter o mesmo nome do projeto' : undefined}
        value={link.folder ?? ''}
        onChange={(e) => void window.cockpit.sdd.link(projectId, e.target.value || null).then(onChanged)}
      >
        <option value="">escolher…</option>
        {link.candidates.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </label>
  )
}
