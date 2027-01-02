// Follow kit and part order even if the connections were added in several
// passes. Keep cable order inside a part and shared destinations together.
export function routeGroups(s, links) {
  const groups = new Map()
  for (const link of links) {
    const part = s.partFor(link)
    const target = s.byId.get(link.to)
    const pad = target.kind === 'pad' ? target : s.byId.get(part?.pad)
    const owner = part ?? pad
    if (!groups.has(owner)) groups.set(owner, { pad, part, links: [] })
    groups.get(owner).links.push(link)
  }

  const { pads, parts } = s.p
  const owners = s.kit
    ? pads.flatMap((pad) => [pad, ...parts.filter((part) => part.pad === pad.id)])
    : parts
  return [...owners, undefined].map((owner) => groups.get(owner)).filter(Boolean)
}

// When moving between layers, keep the same control if there is one
// unambiguous counterpart. Two filters with Cutoff need an explicit choice.
export function groupRoute(s, group, current) {
  const { links } = group
  if (links.includes(current)) return current
  if (current?.kind === 'route') {
    const kind = s.byId.get(current.to)?.kind
    const matches = links.filter((l) => l.key === current.key && s.byId.get(l.to).kind === kind)
    if (matches.length === 1) return matches[0]
  }
  return links[0]
}
