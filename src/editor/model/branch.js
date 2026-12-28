import { divideOutputs, mapOutputs } from './outlets.js'
import { limits } from '../../knf/patch/catalog.js'
import { clean } from './compose.js'
import { address, unique, groupMixer } from './patch.js'
import { inputTree } from './oscillators.js'
import { restoreSources, localParts, paste } from './transfer.js'
import { capture } from './selection.js'

// a new part has its own key and note lifetime. move the whole connected
// set so a pitch reference cannot end up pointing into another part.
function connected(b, root) {
  const ids = new Set([root.id])
  for (const id of ids) {
    for (const m of b.sources) {
      if (m.to === id || m.follows === id) ids.add(m.id)
      if (m.id === id) {
        if (m.to) ids.add(m.to)
        if (m.follows) ids.add(m.follows)
      }
    }
  }
  return b.sources.filter((m) => ids.has(m.id))
}

function available(p, b, m) {
  if (!b?.sources.includes(m) || m.to) return {}
  const count = inputTree(b, m).length
  const linked = connected(b, m).length
  return {
    split: m.kind === 'wave' && b.sources.length + count <= limits.chain,
    move: b.sources.length > linked && p.parts.length < limits.parts,
    linked: linked > count,
    nonlinear: b.fx.filter((o) => o.kind !== 'filter').map((o) => o.name)
  }
}

function setBase(p, m, k, value) {
  m[k] = value
  p.links = p.links.filter((l) => l.to !== m.id || l.key !== k)
  for (const scope of Object.values(p.local)) delete scope[address(m, k)]
}

function split(p, b, m, phaseOrigins = {}) {
  if (!available(p, b, m).split) throw Error('Choose a harmonic carrier with room for its inputs')
  const tree = inputTree(b, m)
  const bundle = capture(p, { sources: tree, root: tree.indexOf(m) }, b.pad, 'both')
  const { sources, root } = restoreSources(p, bundle, b, true)
  const upper = sources[root]
  divideOutputs(m, upper)
  const names = b.sources.slice()
  for (const [i, n] of sources.entries()) {
    phaseOrigins[n.id] = bundle.sources[i].id
    n.name = unique(names, n === upper ? 'High' : n.name)
    names.push(n)
    if (n !== upper) setBase(p, n, 'level', 0)
  }
  b.sources.splice(b.sources.indexOf(m) + 1, 0, ...sources)
  setBase(p, upper, 'low', 0)
  for (const k of ['top', 'high']) {
    // Move, rather than duplicate, the existing upper-band assignments.
    // Their stable IDs keep per-stroke settings and exposed amounts valid.
    p.links = p.links.filter((l) => l.to !== upper.id || l.key !== k)
    for (const l of p.links) if (l.to === m.id && l.key === k) l.to = upper.id
    for (const v of p.views || [])
      v.fields = v.fields.map((path) => (path === address(m, k) ? address(upper, k) : path))
    setBase(p, m, k, 0)
  }
  clean(p)
  if (p.links.length > limits.routes) throw Error('Too many assignments to duplicate this source')
  return upper
}

function separate(p, b, m) {
  if (!available(p, b, m).move) throw Error('Keep at least one source on the original path')
  const nodes = connected(b, m)
  const branch = paste(p, localParts(p, [{ ...b, sources: [] }]), b.pad, true)
  branch.name = unique(
    p.parts.filter((t) => t !== branch && t.pad === b.pad),
    m.name
  )
  b.sources = b.sources.filter((node) => !nodes.includes(node))
  branch.sources = nodes
  // the copied mixer has fresh identities. keep each audible output on its path.
  const inputs = groupMixer(b)?.lanes
  if (inputs) {
    const lanes = groupMixer(branch).lanes
    const ids = new Map(inputs.map((l, i) => [l.id, lanes[i].id]))
    for (const source of nodes) {
      mapOutputs(source, ids)
      for (const v of Object.values(source.variants || {})) mapOutputs(v, ids)
    }
  }
  p.parts.pop()
  p.parts.splice(p.parts.indexOf(b) + 1, 0, branch)
  clean(p)
  if (p.links.length > limits.routes) throw Error('Too many assignments to duplicate these inserts')
  return branch
}

export const branch = { available, split, separate }
