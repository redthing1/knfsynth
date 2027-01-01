import { chain } from '../../model/chain.js'
import { groups } from '../../model/groups.js'
import { outlets } from '../../model/outlets.js'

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
  const single = chain.sourcePath(p, part)
  const mixer = part && groups.mixer(part)
  const ports = part && outlets(part.sources)

  function aroundSplit(stage) {
    const { through, index } = chain.locate(p, stage)
    const parent = find(through.at(-1)?.lane || part)
    const choices = stage.lanes.map((lane) => ({ path: find(lane), name: lane.name }))
    return [
      { path: parent, index, name: 'Before' },
      ...choices,
      { path: find(stage), name: '+ Branch' },
      { path: parent, index: index + 1, name: 'Joined' }
    ]
  }

  function aroundSources() {
    const choices = ports.map(({ node, band, output }) => ({
      path: find(output ? single?.lane : node, band),
      node,
      band
    }))
    choices.push({
      path: find(part),
      index: Number(!!mixer),
      name: ports.length === 2 ? 'Both' : 'Sum'
    })
    return choices
  }

  function nearby(active) {
    const { owner, source } = active
    if (source) return []
    const stage = owner?.kind === 'parallel' ? owner : chain.parallelAt(p, active)
    if (stage) return aroundSplit(stage).filter((item) => item.path)
    if (!part || ports.length < 2 || (mixer && !single)) return []

    const at = active.index ?? chain.orderAt(p, active).length
    const sum = owner === part && at === Number(!!mixer)
    if (!sum && single?.lane !== owner && !part.sources.includes(owner)) return []
    return aroundSources().filter((item) => item.path)
  }

  return { first, available, room, nearby }
}
