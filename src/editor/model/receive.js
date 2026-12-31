import { liveSources } from '../../knf/patch/catalog.js'

// a recorded cut reads the past. a simultaneous note won't put sound into it.
export function liveInput(m) {
  if (m.kind === 'receive' && m.clock) return
  if (liveSources.includes(m.kind)) return m.listen
}

function connected(m, id, parked) {
  if (!parked) return liveInput(m) === id
  return liveSources.some((kind) => (m.kind === kind ? m : m.variants?.[kind])?.listen === id)
}

// a pad carries the sum of its parts. walk in hops so a direct connection
// wins over a longer path, independent of the order on screen.
export function receivePaths(parts, owner, parked = false) {
  const paths = new Map()
  function add(b, path) {
    paths.set(b.id, path)
    if (b.pad && !paths.has(b.pad)) paths.set(b.pad, path)
  }
  add(owner, [owner])
  for (const [id, path] of paths) {
    for (const b of parts) {
      if (paths.has(b.id)) continue
      if (b.sources.some((s) => connected(s, id, parked))) add(b, [...path, b])
    }
  }
  return paths
}

// follow an unambiguous input back to the key that makes it sound.
export function inputPath(s, m) {
  const path = []
  let owner = s.owners.get(m.id)
  while (owner) {
    path.unshift(owner)
    const input = liveInput(m) ?? (owner.sources.length === 1 && liveInput(owner.sources[0]))
    owner = input && s.byId.get(input)
    if (owner?.kind === 'pad') {
      path.unshift(owner)
      break
    }
    m = owner
  }
  return path
}

// include parked connections here so switching models cannot close a cycle.
export function receiveInputs(parts, owner, inputs = parts) {
  const blocked = receivePaths(parts, owner, true)
  return inputs.filter((b) => b.kind !== 'main' && !blocked.has(b.id))
}
