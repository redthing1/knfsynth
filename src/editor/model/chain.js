import {
  effects,
  feedbackPaths,
  labels,
  limits,
  mixers,
  modEffects,
  modStop,
  sharedEffects
} from '../../knf/patch/catalog.js'
import { create, defaults } from './create.js'
import { clean } from './cleanup.js'
import { modCount, modOutputs, modPrefix, modTaps, modTargets, storedInputs } from './mod_path.js'
import { inputTree, sourceReferences } from './oscillators.js'
import {
  bandName,
  outlets,
  savedBands,
  separated,
  sourceLaneName,
  sourceMixerName
} from './outlets.js'
import {
  chainNodes,
  usesControls,
  flattenStroke,
  groupMixer,
  insertNodes,
  modulationNodes,
  parkedOutput,
  partOf,
  pathsOf,
  read,
  signalChain,
  uid,
  unique,
  write
} from './patch.js'

function modSource(part, node) {
  return part?.sources.find((source) => source.modFx?.includes(node))
}

// reading a gap, including a new destination in a menu, never creates a path.
function stagesAt(p, { owner, source }) {
  if (source) return source.modFx || []
  return owner ? owner.fx || [] : p.bus
}

function orderAt(p, path) {
  const order = orderOf(p, stagesAt(p, path))
  if (!path.pin) return order
  return order.slice(0, modStop(path.source, path.pin.modTap))
}

// indices always address the audible order. only the root of a part
// stores the envelope separately, so it stays out of insert budgets.
function orderOf(p, fx) {
  const part = p.parts.find((b) => b.fx === fx)
  return part ? signalChain(part) : fx
}

function editOrder(p, fx, change) {
  const part = p.parts.find((b) => b.fx === fx)
  if (!part) return change(fx)
  const order = signalChain(part)
  const result = change(order)

  const at = order.indexOf(part.amp)
  const groups = Number(order[0]?.kind === 'groups')
  if (at < groups) throw Error('Keep Amp after source paths')
  order.splice(at, 1)
  fx.splice(0, fx.length, ...order)
  if (at === groups) delete part.preAmp
  else part.preAmp = at - groups
  return result
}

function put(p, target, node, at) {
  const fx = Array.isArray(target) ? target : (target.modFx ||= [])
  if (at === 0 && fx[0]?.kind === 'groups') throw Error('Groups must come first')
  editOrder(p, fx, (order) => order.splice(at ?? order.length, 0, node))
}

function erase(p, { fx, index, stage, part, source }) {
  if (source) {
    // keep receivers at the gap left by a removed processor, before any later stages.
    const previous = fx[index - 1]?.id ?? ''
    for (const plug of storedInputs(part)) {
      if (plug.modTap === stage.id) plug.modTap = previous
    }
  }
  editOrder(p, fx, (order) => order.splice(index, 1))
}

function find(fx, target, through = [], order = fx) {
  for (const [index, stage] of order.entries()) {
    if (stage === target) return { fx, order, index, stage, through }
    for (const lane of pathsOf(stage)) {
      const step = { fx, order, index, stage, lane }
      if (lane === target) return { ...step, through }
      const path = find(lane.fx || [], target, [...through, step])
      if (path) return path
    }
  }
}

function locate(p, node) {
  const part = partOf(p, node.id)
  const source = modSource(part, node)
  const root = source?.modFx || part?.fx || p.bus
  const place = find(root, node, [], orderOf(p, root))
  if (place) return { ...place, part, source, root }
}

function path(p, node) {
  const place = locate(p, node)
  if (!place) return []
  return place.lane ? [...place.through, place] : place.through
}

function branchGap(p, node) {
  if (node.kind === 'lane') return { owner: node }
  const place = locate(p, node)
  if (place?.source) return { owner: place.part, source: place.source, index: place.index + 1 }
  const lane = place?.through.at(-1)?.lane
  if (lane) return { owner: lane, index: place.index + 1 }
}

// leaving a branch lands just after its join, even with more processing downstream.
function insertPaths(p, part, place) {
  const target = place.owner?.kind === 'parallel' ? part : place.owner
  const direct = part?.sources.includes(target)
  if (place.source || (target && !direct && !target.fx))
    return { paths: [{ ...place }], splits: [] }

  const nested = target && target !== part && !direct
  const through = nested ? path(p, target) : []
  const joins = new Map(through.map(({ fx, index }) => [fx, index + 1]))
  if (feedbackPaths[target?.kind]) {
    const { fx, index } = locate(p, target)
    joins.set(fx, index + 1)
  }
  const paths = []
  const splits = []
  function visit(owner, stage, parent) {
    const fx = owner?.fx || p.bus
    const index = owner === target ? place.index : joins.get(fx)
    paths.push(stage ? { owner, stage, parent, index } : { owner, index })
    const container = stage ? owner : undefined
    for (const m of fx) {
      if (m.kind === 'parallel') splits.push({ owner: m, parent: container })
      for (const lane of pathsOf(m)) visit(lane, m, container)
    }
  }
  if (direct) joins.set(part.fx, Number(!!groupMixer(part)))
  visit(direct || nested ? part : target)

  // An assigned outlet already has a lane in the tree. An untreated
  // outlet needs a lane only if the player accepts the edit.
  if (part) {
    const ports = outlets(part.sources)
    if (direct || ports.length > 1) {
      for (const { node, band, output } of ports) {
        if (!output) paths.push(band ? { owner: node, band, index: 0 } : { owner: node, index: 0 })
      }
    }
    if (direct && place.band && bandName(target) && !separated(target))
      paths.push({ owner: target, band: true, index: 0 })
  }
  return { paths, splits }
}

// Keep the old fader and its assignments. An emptied return goes dry when
// muting it would cut off the only route for that input, e.g. a 100/0 pair.
function emptiedBranch(p, { stage, lane }, pad, scope) {
  function power(stroke) {
    const value = (m, key) => read(p, m, key, stroke)
    if (!value(lane, 'on')) return 0

    const port = (m) => value(stage, 'type') && value(m, 'input')
    const live = stage.lanes.filter((m) => m !== lane && value(m, 'on') && value(m, 'level'))
    const inputs = new Set(live.map(port))
    const whole = inputs.has(0) || (inputs.has(1) && inputs.has(2))
    return Number(!whole && !inputs.has(port(lane)))
  }

  const strokes = pad ? [pad + 'A', pad + 'B'].map((key) => [key, power(key)]) : []
  return { lane, on: power(), strokes, state: power(scope) ? 'dry' : 'off' }
}

function branchTarget(p, node, stage, scope, from = locate(p, node)) {
  if (stage?.kind !== 'parallel' || stage === node || !movable(node)) return
  const target = locate(p, stage)
  if (!from || !target || contains(node, target.fx)) return
  if (!fits(p, target.part, node, { from: from.part, extra: 1 })) return

  const current = from.through.at(-1)
  const single = current?.stage.kind === 'parallel' && from.fx.length === 1
  if (single && current.stage === stage) return
  const inlet = from.through.find((step) => step.stage === stage)?.lane
  return {
    owner: stage,
    parent: target.through.at(-1)?.lane,
    newLane: branchName(p, stage),
    from,
    empty: single && emptiedBranch(p, current, from.part?.pad, scope),
    inlet,
    input: inlet ? read(p, inlet, 'input', scope) : 0
  }
}

const defaultsMatch = (m, initial) =>
  Object.entries(initial).every(([key, value]) => m[key] === value)

// An untouched one-to-one source mixer can be drawn as a row per
// oscillator. Named, automated or shared lanes retain their own faders.
function sourceLanes(p, part) {
  const stage = part?.sources && groupMixer(part)
  if (!stage || stage.name !== sourceMixerName || !defaultsMatch(stage, defaults('groups'))) return

  const sources = new Map()
  const ports = outlets(part.sources)
  const owned = new Set([stage.id])
  for (const [i, lane] of stage.lanes.entries()) {
    if (lane.name !== sourceLaneName(i + 1) || !defaultsMatch(lane, defaults('lane'))) return
    const routed = ports.filter((port) => port.output === lane.id)
    if (routed.length !== 1 || separated(routed[0].node) || savedBands(part, lane).length) return
    sources.set(lane, routed[0].node)
    owned.add(lane.id)
  }
  if (!usesControls(p, owned)) return sources
}

// Only a change of scope between individual sources and their join can
// carry this path. A move farther down the chain leaves the mixer intact.
function sourceScope(p, part, node, { owner, index, band, source }) {
  if (!part || band || source) return
  const direct = part.sources.includes(owner) && !owner.output && !separated(owner)
  const join = owner === part && index === 1
  if (!direct && !join) return
  const lanes = sourceLanes(p, part)
  if (lanes?.size !== 1) return
  const [lane] = lanes.keys()
  if (lane.fx.length === 1 && lane.fx[0] === node) return lane
}

// The menu, insertion marks and pointer drops share the same admissible
// destinations. An existing effect only needs space for a new path.
function canMoveTo(p, node, path, from = locate(p, node)) {
  if (!from || !reorderable(node)) return false
  const { owner, source, index, band } = path
  if (owner?.kind === 'parallel') return !!branchTarget(p, node, owner, '', from)
  const target = owner && partOf(p, owner.id)
  const direct = target?.sources.includes(owner)
  if (direct) {
    if (source || (band && !bandName(owner)) || (band ? owner.bandOutput : owner.output))
      return false
  } else if (owner && !owner.fx) return false

  const fx = stagesAt(p, path)
  if (index != null && (!Number.isInteger(index) || index < 0 || index > orderAt(p, path).length))
    return false
  if (node.kind === 'amp' && fx !== from.fx) return false
  if (fx[0]?.kind === 'groups' && index === 0) return false
  if (contains(node, fx)) return false

  const reuse = direct && sourceScope(p, from.part, node, path)
  const extra = reuse ? 0 : extraSlots(owner, target)
  return fits(p, target, node, { from: from.part, source, extra })
}

function movePaths(p, node, place = locate(p, node), scope = '') {
  const { part } = place
  if (node.kind === 'amp') return [{ owner: part, index: place.index }]
  const owner = place.through.at(-1)?.lane || part
  const { paths: locations, splits } = insertPaths(p, part, { owner })
  const paths = locations.filter((path) => canMoveTo(p, node, path, place))

  // Keep a split's new destination beside its existing branches, including
  // when the final branch contains a split of its own.
  for (const { owner: stage } of splits) {
    const extra = branchTarget(p, node, stage, scope, place)
    if (!extra) continue
    const last = paths.findLastIndex(({ owner }) => owner?.fx && contains(stage, owner.fx))
    paths.splice(last + 1, 0, extra)
  }
  if (part && modCompatible(node)) {
    const outputs = modOutputs(p, part, scope)
    for (const m of part.sources) {
      if (m.modFx?.length || outputs.has(m.id)) paths.push({ owner: part, source: m })
    }
  }
  const here = paths.find((path) => stagesAt(p, path) === place.fx)
  here.index = place.index
  return paths
}

function freeSlots(p, part) {
  const owner = part || p
  return (owner.sources ? limits.chain : limits.bus) - insertNodes(owner).length
}

function fitsSources(part, sources) {
  return (
    sources.length + part.sources.length <= limits.chain &&
    modulationNodes(sources).length <= freeSlots(part)
  )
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

// a borrowed filter brings a single copy of its drivers and their input chains.
function driverInputs(part, node) {
  const ids = drivers(chainNodes([node]))
  if (!ids.size) return {}
  const sources = new Set()
  for (const m of part.sources)
    if (ids.has(m.id)) for (const input of inputTree(part, m, true)) sources.add(input)
  const playing = [...sources]
  return { playing, drivers: [...playing, ...sourceReferences(part, playing)] }
}

function modCompatible(node) {
  return [node, ...Object.values(node.variants || {})].every(
    (fx) => modEffects.includes(fx.kind) && !fx.driver && !fx.listen && !fx.lanes && !fx.fx
  )
}

function checkModulation(node) {
  if (!modCompatible(node)) throw Error('Choose a mono effect without filter FM')
}

function requirements(node, inputs = []) {
  const nodes = chainNodes([node])
  const driven = drivers(nodes).size
  return {
    size: nodes.length + modulationNodes(inputs).length,
    stereo: nodes.some((m) => sharedEffects.includes(m.kind) || parkedOutput(m)),
    mod: modCompatible(node),
    ...(driven ? { driven: true, sources: inputs.length } : {})
  }
}

function accepts(part, room, { size, stereo, driven, mod, sources = 0 }, source) {
  if (size > room || (source && !mod)) return false
  return part ? !stereo && part.sources.length + sources <= limits.chain : !driven && !source
}

// a move inside the same chain uses its existing slots. creating a path
// under the pointer takes one more even when the processor stays put.
function fits(p, target, node, move) {
  const room = freeSlots(p, target) - (move?.extra || 0)
  if (move?.source && (!target?.sources.includes(move.source) || !modCompatible(node))) return false
  if (move && target?.id === move.from?.id) return room >= 0
  const needs = requirements(node)
  return !(move && needs.driven) && accepts(target, room, needs)
}

function branchName(p, stage, name) {
  const order = stage.lanes.length + 1
  return unique(chainNodes(locate(p, stage).root), name || 'Branch ' + order)
}

function addPath(p, stage, name = '', level = 0) {
  const label = branchName(p, stage, name)
  const lane = create('lane', uid(p), label, { level })
  stage.lanes.push(lane)
  return lane
}

const branchLevel = 25
const equalLevel = (count) => 100 / count

// Only rebalance the untouched pair. Extra paths, custom faders and the
// other stroke keep their levels and their own choice of input.
function divide(p, stage, type, scope = '') {
  const was = read(p, stage, 'type', scope)
  if (was === type) return
  write(p, stage, 'type', type, scope)
  if (!!was === !!type) return
  const [a, b] = stage.lanes
  const input = (lane) => read(p, lane, 'input', scope)
  if (type && stage.lanes.every((lane) => !input(lane))) {
    write(p, a, 'input', 1, scope)
    write(p, b, 'input', 2, scope)
  }
  if (stage.lanes.length !== 2 || input(a) + input(b) !== 3) return
  const from = type ? equalLevel(2) : 100
  if (stage.lanes.every((lane) => read(p, lane, 'level', scope) === from))
    for (const lane of stage.lanes) write(p, lane, 'level', type ? 100 : equalLevel(2), scope)
}

// adding a new return should be audible without rewriting the other levels
// or their modulation. a new pair of dry branches sums to unity.
function branch(p, stage, input = 0) {
  const path = addPath(p, stage, '', branchLevel)
  path.input = input
  return path
}

function destination(p, owner, node) {
  const part = owner && partOf(p, owner.id)
  if (part?.sources.includes(owner)) {
    checkModulation(node)
    return { part, target: owner }
  }
  if (owner && !owner.fx) throw Error('Choose an insert path')
  if (part && stereoOnly(node)) throw Error(node.name + ' needs the shared stereo output')
  return { part, target: owner?.fx || p.bus }
}

function insert(p, owner, kind, options = {}, at) {
  if (kind === 'groups') throw Error('Choose the inputs to group first')
  const { part, target } = destination(p, owner, { kind, name: labels[kind], ...options })
  const node = create(kind, uid(p), unique(insertNodes(part || p), labels[kind]), options)
  put(p, target, node, at)
  if (kind === 'parallel') {
    const level = node.type ? 100 : equalLevel(2)
    addPath(p, node, '', level).input = 1
    addPath(p, node, '', level).input = 2
  }
  return node
}

function split(p, node, count = 1) {
  if (node.kind === 'groups') throw Error('Groups must come first')
  const { fx, order, index, through, part, source } = locate(p, node)
  if (source) throw Error('Keep the modulation path in series')
  if (
    count < 1 ||
    index + count > order.length ||
    order.slice(index, index + count).some((m) => m === part?.amp || m.kind === 'groups')
  )
    throw Error('Choose adjacent processors on one side of Amp')
  if (freeSlots(p, part) < 1 + Math.max(2, count)) throw Error('No free inserts')

  // a single wrapped processor keeps the sound. spreading a series
  // across the same input starts each return at an equal share.
  const stage = insert(p, through.at(-1)?.lane || part, 'parallel', {}, index)
  const items = editOrder(p, fx, (order) => order.splice(index + 1, count))
  for (const [i, item] of items.entries()) {
    const lane = stage.lanes[i] ?? addPath(p, stage)
    lane.level = equalLevel(count)
    lane.fx.push(item)
  }
  if (count === 1) stage.lanes[1].level = 0
  return stage
}

// Keep the existing processor in place on other strokes. There it still
// hears the full input, with the new dry return at zero.
function isolate(p, node, { type, input }, scope = '') {
  const stage = split(p, node)
  const [wet, dry] = stage.lanes
  write(p, stage, 'type', type, scope)
  write(p, wet, 'input', input, scope)
  write(p, dry, 'input', 3 - input, scope)
  write(p, dry, 'level', 100, scope)
  return stage
}

// adding alongside a lane belongs to its current split. a gap next to a
// split in a straight chain can also feed that split directly.
function parallelAt(p, { owner, index, source }) {
  if (source) return
  if (owner?.kind === 'lane') {
    const { stage } = locate(p, owner)
    if (stage.kind === 'parallel') return stage
  }
  if (owner && !owner.fx) return
  const list = orderOf(p, owner?.fx || p.bus)
  const at = index ?? list.length
  const left = list[at - 1],
    right = list[at]
  if (left?.kind === 'parallel' && right?.kind === 'parallel') return
  if (left?.kind === 'parallel') return left
  if (right?.kind === 'parallel') return right
}

function stereoOnly(node) {
  return requirements(node).stereo
}

// 'at' addresses a gap in the original list. moving a whole split carries
// the identities, processors, parked models and assignments of its paths.
function move(p, node, to, at, scope = '') {
  const place = locate(p, node)
  const { fx, index, part } = place
  const list = Array.isArray(to)
  if (!list && !p.parts.some((b) => b.sources.includes(to))) throw Error('Choose an insert path')
  if (!list || p.parts.some((b) => b.sources.some((m) => m.modFx === to))) checkModulation(node)
  const target = list ? to : to.modFx || []
  if (node.kind === 'amp' && fx !== target) throw Error('Keep Amp on the main path of this part')
  if (node.kind === 'groups' || (at === 0 && target[0]?.kind === 'groups'))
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

  if (fx === target) {
    editOrder(p, fx, (order) => {
      const gap = at ?? order.length
      order.splice(index, 1)
      order.splice(gap - Number(index < gap), 0, node)
    })
  } else {
    erase(p, place)
    put(p, to, node, at)
  }
  clean(p)
  return node
}

function contains(node, target) {
  return pathsOf(node).some(
    (lane) => lane.fx === target || lane.fx?.some((stage) => contains(stage, target))
  )
}

// a direct return to series must not discard an edited mixer. the mixer's
// own menu still offers an explicit removal for more involved routings.
function equalBranches(p, stage) {
  if (stage.kind !== 'parallel' || stage.lanes.some((l) => l.fx.length !== 1)) return false
  if (!defaultsMatch(stage, defaults('parallel'))) return false
  const lane = { ...defaults('lane'), level: equalLevel(stage.lanes.length) }
  const ids = new Set([stage.id])
  for (const [i, path] of stage.lanes.entries()) {
    lane.input = i < 2 ? i + 1 : 0
    if (!defaultsMatch(path, lane)) return false
    ids.add(path.id)
  }

  return !usesControls(p, ids)
}

function flatten(p, stage, keep = stage.lanes) {
  if (stage.kind !== 'parallel') throw Error('Only parallel paths can be put in series')
  const { fx, index } = locate(p, stage)
  const processors = keep.flatMap((lane) => lane.fx)
  editOrder(p, fx, (order) => order.splice(index, 1, ...processors))
  return processors
}

const isMixer = (node) => mixers.includes(node.kind)
const isInsert = (node) => isMixer(node) || effects.includes(node.kind)
const movable = (node) => isInsert(node) && node.kind !== 'groups'
const reorderable = (node) => node.kind === 'amp' || movable(node)

export const chain = {
  modCount,
  modPrefix,
  modTaps,
  modTargets,
  modSource,
  stagesAt,
  orderAt,
  orderOf,
  destination,
  put,
  erase,
  locate,
  path,
  freeSlots,
  splitSlots,
  extraSlots,
  accepts,
  requirements,
  driverInputs,
  fitsSources,
  fits,
  addPath,
  branch,
  branchName,
  branchLevel,
  equalLevel,
  equalBranches,
  divide,
  split,
  isolate,
  parallelAt,
  branchGap,
  branchTarget,
  sourceLanes,
  sourceScope,
  canMoveTo,
  insertPaths,
  movePaths,
  move,
  contains,
  flatten,
  isInsert,
  isMixer,
  movable,
  reorderable,
  stereoOnly
}
export { insert }
