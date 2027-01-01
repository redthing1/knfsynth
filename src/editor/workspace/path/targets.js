import { chain } from '../../model/chain.js'
import { groups } from '../../model/groups.js'
import { outlets, separated } from '../../model/outlets.js'

// With one outlet the wire goes straight into the chain. Adding a
// filter there should not create a mixer that a second source bypasses.
export function sourceTarget(part, node, band = false) {
  const lane = groups.destination(part, node, band ? 'band' : '')
  if (lane) return { owner: lane, index: 0 }
  if (!band && !separated(node) && part.sources.length === 1 && !groups.mixer(part))
    return { owner: part, index: 0 }
  return { owner: node, band, index: 0 }
}

// Every destination remembers its own gap. Only the selected path goes
// into the patch, so comparing placements never creates an empty lane.
export function targets(p, part, start) {
  const { paths, splits } = chain.insertPaths(p, part, start)
  const free = chain.freeSlots(p, part)
  const room = (path) => free - chain.extraSlots(path.owner, part)
  const available = paths.filter((path) => room(path) > 0)
  if (free > 0) available.push(...splits)

  function find(owner, band = false) {
    return available.find(
      (path) => (path.owner ?? null) === (owner ?? null) && !!path.band === !!band
    )
  }

  const first = find(start.owner, start.band)
  if (first && start.input != null) first.input = start.input
  const sources = chain.sourceLanes(p, part)
  const mixer = part && groups.mixer(part)
  const ports = part && outlets(part.sources)

  function aroundSplit(stage) {
    const { through, index } = chain.locate(p, stage)
    const parent = find(through.at(-1)?.lane || part)
    const choices = stage.lanes.map((lane) => ({ path: find(lane), name: lane.name, lane }))
    return [
      { path: parent, index, name: 'Before' },
      ...choices,
      { path: find(stage), name: '+ Branch' },
      { path: parent, index: index + 1, name: 'Joined' }
    ]
  }

  function aroundSources() {
    const choices = ports.map(({ node, band }) => {
      const target = sourceTarget(part, node, band)
      return { path: find(target.owner, target.band), node, band }
    })
    choices.push({
      path: find(part),
      index: Number(!!mixer),
      name: ports.length === 2 ? 'Both' : 'Sum'
    })
    return choices
  }

  // Keep a comparison inside its own split, even if its join sits
  // on another branch, or two splits are directly adjacent.
  let previous = []
  function nearby(active) {
    const { owner, source } = active
    if (source) return []
    const at = active.index ?? chain.orderAt(p, active).length
    if (previous.some(({ path, index }) => path === active && (index == null || index === at)))
      return previous

    const stage = owner?.kind === 'parallel' ? owner : chain.parallelAt(p, active)
    if (stage) {
      previous = aroundSplit(stage).filter((item) => item.path)
      return previous
    }
    if (!part || ports.length < 2 || (mixer && !sources)) return []

    const sum = owner === part && at === Number(!!mixer)
    if (!sum && !sources?.has(owner) && !part.sources.includes(owner)) return []
    previous = aroundSources().filter((item) => item.path)
    return previous
  }

  return { first, available, room, nearby }
}
