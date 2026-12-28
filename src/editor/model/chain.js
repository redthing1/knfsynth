import { effects, labels, limits, mixers, stereoEffects } from '../../knf/patch/catalog.js'
import { create } from './create.js'
import { chainNodes, flattenStroke, partOf, uid, unique } from './patch.js'

// the tree is the only routing document. reconstruct the breadcrumb and
// neighbouring stages at the moment an operation needs them.
function find(fx, target, through = []) {
  for (const [index, stage] of fx.entries()) {
    if (stage === target) return { fx, index, stage, through }
    if (!mixers.includes(stage.kind)) continue
    for (const lane of stage.lanes) {
      const step = { fx, index, stage, lane }
      if (lane === target) return { ...step, through }
      const path = find(lane.fx, target, [...through, step])
      if (path) return path
    }
  }
}

function locate(p, node) {
  const part = partOf(p, node.id)
  const root = part?.fx || p.bus
  const place = find(root, node)
  if (place) return { ...place, part, root }
}

function path(p, node) {
  const place = locate(p, node)
  if (!place) return []
  return place.lane ? [...place.through, place] : place.through
}

function freeSlots(p, part) {
  return (part ? limits.chain : limits.bus) - chainNodes(part?.fx || p.bus).length
}

const splitSlots = 3

function extraSlots(owner, part, parallel = false) {
  const path = part?.sources.includes(owner)
    ? part.fx[0]?.kind === 'groups'
      ? 1
      : 2
    : Number(owner?.kind === 'parallel')
  return path + (parallel ? splitSlots : 0)
}

// parked filters retain their input even if the active model has none.
function drivers(nodes) {
  const ids = new Set()
  for (const fx of nodes) {
    if (fx.driver) ids.add(fx.driver)
    if (fx.variants)
      for (const model of Object.values(fx.variants)) if (model.driver) ids.add(model.driver)
  }
  return ids
}

function requirements(node) {
  const nodes = chainNodes([node])
  const driven = drivers(nodes).size
  return {
    size: nodes.length,
    stereo: nodes.some((m) => stereoEffects.includes(m.kind)),
    ...(driven ? { driven: true } : {})
  }
}

function accepts(part, room, { size, stereo, driven }) {
  return size <= room && !(part ? stereo : driven)
}

// a move inside the same chain uses its existing slots. creating a path
// under the pointer takes one more even when the processor stays put.
function fits(p, target, node, move) {
  const room = freeSlots(p, target) - (move?.extra || 0)
  if (move && target?.id === move.from?.id) return room >= 0
  const needs = requirements(node)
  return !(move && needs.driven) && accepts(target, room, needs)
}

function addPath(p, stage, name = '', level = 0) {
  const order = stage.lanes.length + 1
  const label = unique(chainNodes(locate(p, stage).root), name || 'Branch ' + order)
  const lane = create('lane', uid(p), label, { level })
  stage.lanes.push(lane)
  return lane
}

const branchLevel = 25

// adding a new return should be audible without rewriting the other levels
// or their modulation. a new pair of dry branches sums to unity.
function branch(p, stage) {
  return addPath(p, stage, '', branchLevel)
}

function insert(p, owner, kind, options = {}, at) {
  const fx = owner?.fx || p.bus
  if (kind === 'groups') throw Error('Choose the inputs to group first')
  if (at === 0 && fx[0]?.kind === 'groups') throw Error('Groups must come first')
  const root = owner?.kind === 'lane' ? locate(p, owner).root : fx
  if (root !== p.bus && stereoEffects.includes(kind))
    throw Error(labels[kind] + ' needs the shared stereo output')
  const node = create(kind, uid(p), unique(chainNodes(root), labels[kind]), options)
  fx.splice(at ?? fx.length, 0, node)
  if (kind === 'parallel') {
    addPath(p, node, '', 50)
    addPath(p, node, '', 50)
  }
  return node
}

function split(p, node) {
  if (node.kind === 'groups') throw Error('Groups must come first')
  const { fx, index, through, part } = locate(p, node)
  const stage = insert(p, through.at(-1)?.lane || part, 'parallel', {}, index)
  // wrapping an existing processor must leave its sound alone.
  stage.lanes[0].level = 100
  stage.lanes[1].level = 0
  stage.lanes[0].fx.push(...fx.splice(index + 1, 1))
  return stage
}

function stereoOnly(node) {
  return requirements(node).stereo
}

// 'at' addresses a gap in the original list. moving a whole split carries
// the identities, processors, parked models and assignments of its paths.
function move(p, node, target, at = target.length, scope = '') {
  const { fx, index, part } = locate(p, node)
  if (node.kind === 'groups' || (!at && target[0]?.kind === 'groups'))
    throw Error('Groups must come first')
  if (node.kind === 'lane' || contains(node, target)) throw Error('Cannot move a path into itself')
  const shared = target === p.bus || p.bus.some((m) => contains(m, target))
  if (!shared && !part && stereoOnly(node))
    throw Error(node.name + ' needs the shared stereo output')
  if (
    part &&
    target !== part.fx &&
    !part.fx.some((m) => contains(m, target)) &&
    requirements(node).driven
  )
    throw Error('Copy the filter with its source or disconnect FM first')
  if (part?.pad && shared) {
    const nodes = chainNodes([node])
    const owned = new Set(nodes.map((m) => m.id))
    const links = p.links.filter((m) => owned.has(m.to))
    flattenStroke([...nodes, ...links], scope, p.local[scope])
  }

  if (fx === target && index < at) at--
  fx.splice(index, 1)
  target.splice(at, 0, node)
}

function contains(node, target) {
  return (
    mixers.includes(node.kind) &&
    node.lanes.some(
      (lane) => lane.fx === target || lane.fx.some((stage) => contains(stage, target))
    )
  )
}

function flatten(p, stage, keep = stage.lanes) {
  if (stage.kind !== 'parallel') throw Error('Only parallel paths can be put in series')
  const { fx, index } = locate(p, stage)
  const processors = keep.flatMap((lane) => lane.fx)
  fx.splice(index, 1, ...processors)
  return processors
}

const isMixer = (node) => mixers.includes(node.kind)
const isInsert = (node) => isMixer(node) || effects.includes(node.kind)
const movable = (node) => isInsert(node) && node.kind !== 'groups'

export const chain = {
  locate,
  path,
  freeSlots,
  splitSlots,
  extraSlots,
  accepts,
  requirements,
  drivers,
  fits,
  addPath,
  branch,
  branchLevel,
  split,
  move,
  contains,
  flatten,
  isInsert,
  isMixer,
  movable,
  stereoOnly
}
export { insert }
