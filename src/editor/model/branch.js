import { divideOutputs, mapOutputs } from './outlets.js'
import { filterEngines, limits } from '../../knf/patch/catalog.js'
import { clean } from './compose.js'
import { chain } from './chain.js'
import { address, chainNodes, unique, groupMixer } from './patch.js'
import { inputTree, outputsOf, sourcePairs } from './oscillators.js'
import { restoreSources, localParts, paste } from './transfer.js'
import { capture, internalWires } from './selection.js'

// a new part has its own key and note lifetime. move the whole connected
// set so a tuning or trigger link cannot point into another part.
function connected(b, root) {
  const pairs = sourcePairs(b)
  for (const wire of b.wires || []) if (wire.to) pairs.push([wire.from, wire.to])
  const ids = new Set([root.id])
  for (const id of ids) {
    for (const [from, to] of pairs) {
      if (from === id) ids.add(to)
      if (to === id) ids.add(from)
    }
  }
  return b.sources.filter((m) => ids.has(m.id))
}

function available(p, b, m) {
  if (!b?.sources.includes(m) || outputsOf(b, m).length) return {}
  const tree = inputTree(b, m, true)
  const linked = connected(b, m).length
  return {
    split: m.kind === 'wave' && chain.fitsSources(b, tree),
    move: b.sources.length > linked && p.parts.length < limits.parts,
    linked: linked > tree.length,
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
  const tree = inputTree(b, m, true)
  const wires = internalWires(b, tree)
  const sends = b.sends?.filter((s) => s.from === m.id && !s.outlet) || []
  const bundle = capture(p, { sources: tree, root: tree.indexOf(m), wires, sends }, b.pad, 'both')
  const { sources, root, sends: copies } = restoreSources(p, bundle, b, true)
  const upper = sources[root]
  divideOutputs(m, upper)
  // copy full-range sends onto both halves. a band send follows its
  // original frequencies with its own assignments and stroke settings.
  for (const send of b.sends || [])
    if (send.from === m.id && send.outlet === 'band') send.from = upper.id
  if (copies.length) b.sends.push(...copies)
  const names = b.sources.slice()
  for (const [i, n] of sources.entries()) {
    phaseOrigins[n.id] = bundle.sources[i].id
    for (const [j, fx] of (n.modFx || []).entries())
      if (filterEngines.includes(fx.kind)) phaseOrigins[fx.id] = bundle.sources[i].modFx[j].id
    n.name = unique(names, n === upper ? 'High' : n.name)
    names.push(n)
    if (n !== upper) setBase(p, n, 'level', 0)
  }
  b.sources.splice(b.sources.indexOf(m) + 1, 0, ...sources)
  setBase(p, upper, 'low', 0)
  // keep the original modulation IDs when the upper level moves.
  p.links = p.links.filter((l) => l.to !== upper.id || l.key !== 'top')
  for (const l of p.links) if (l.to === m.id && l.key === 'top') l.to = upper.id
  for (const v of p.views || [])
    v.fields = v.fields.map((path) => (path === address(m, 'top') ? address(upper, 'top') : path))
  setBase(p, m, 'top', 0)
  clean(p)
  if (p.links.length > limits.routes) throw Error('Too many assignments to duplicate this source')
  return upper
}

function separate(p, b, m, phaseOrigins = {}) {
  if (!available(p, b, m).move) throw Error('Keep at least one source on the original path')
  const nodes = connected(b, m)
  const movingIds = new Set(nodes.map((n) => n.id))
  const settings = { ...b, sources: [] }
  delete settings.wires
  if (b.sends) settings.sends = b.sends.filter((s) => !s.from)
  const branch = paste(p, localParts(p, [settings]), b.pad, true)
  const original = chainNodes(b.fx)
  for (const [i, node] of chainNodes(branch.fx).entries()) {
    if (filterEngines.includes(node.kind)) phaseOrigins[node.id] = original[i].id
  }
  if (b.wires) {
    branch.wires = b.wires.filter((w) => movingIds.has(w.from))
    b.wires = b.wires.filter((w) => !movingIds.has(w.from))
  }
  const moving = b.sends?.filter((s) => movingIds.has(s.from))
  if (moving?.length) {
    b.sends = b.sends.filter((s) => !moving.includes(s))
    branch.sends.push(...moving)
  }
  branch.name = unique(
    p.parts.filter((t) => t !== branch && t.pad === b.pad),
    m.name
  )
  b.sources = b.sources.filter((node) => !movingIds.has(node.id))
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
