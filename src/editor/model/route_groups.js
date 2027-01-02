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

export const routePath = (link) => link.to + '.' + link.key

// Use the same eligible fields as the full board, including stroke scope.
// The picker counts editors, even if several connections share a panel.
export function editorGroups(s, groups, fields) {
  const choices = []
  for (const group of groups) {
    const links = group.links.filter((l) => fields.has(routePath(l)))
    if (!links.length) continue
    const ids = new Set(links.map((l) => s.panelId(l.to)))
    choices.push({ ...group, links, ids })
  }
  return choices
}

export function editorChoice(s, groups, current) {
  const active =
    groups.find((g) => g.links.includes(current)) ??
    groups.find((g) => g.part === s.recentPart) ??
    groups.find((g) => g.pad && g.pad.id === s.pad) ??
    groups[0]
  const pad = active.pad ? groups.filter((g) => g.pad === active.pad) : []
  return { active, pad }
}

// Put matching editors beside one another within a pad or a Voice sound.
// Across the kit, keep each pad together. Repeated kinds are ambiguous.
function comparisonOrder(s, groups, route) {
  if (groups.length < 2) return
  const kind = (id) => s.byId.get(id).kind
  const first = groups[0]
  const order = new Set([kind(s.panelId(route.to)), ...[...first.ids].map(kind)])

  for (const { pad, ids } of groups) {
    if (pad !== first.pad || ids.size !== order.size) return
    const types = new Set([...ids].map(kind))
    if (types.size !== order.size) return
    for (const type of types) if (!order.has(type)) return
  }
  return new Map([...order].map((type, i) => [type, i]))
}

export function editorSelection(s, groups, current) {
  const { active } = editorChoice(s, groups, current)
  const route = groupRoute(s, active, current)
  const order = comparisonOrder(s, groups, route)
  const links = groups.flatMap((g) => g.links)
  if (order) {
    const index = (l) => order.get(s.byId.get(s.panelId(l.to)).kind)
    links.sort((a, b) => index(a) - index(b))
  }
  return { paths: links.map(routePath), route }
}
