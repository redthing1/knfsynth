import {
  audioLinks,
  audioDrivers,
  canDrive,
  defs,
  isAudioDriver,
  isImpactSource,
  isOscillator,
  labels,
  limits,
  oscillators
} from '../../knf/patch/catalog.js'

import { scaledUnit } from '../fabric/parameter.js'
import { create } from './create.js'
import { modulationNodes, uid } from './patch.js'

export const wiresFrom = (part, m) => (part.wires || []).filter((wire) => wire.from === m.id)
export const wiresAt = (part, m) =>
  (part.wires || []).filter((w) => w.from === m.id || (isOscillator(m) && w.to === m.id))
export const wireBetween = (part, from, to) =>
  part.wires?.find((wire) => wire.from === from.id && wire.to === to.id)

// A saved oscillator connection sleeps while an audio-only model occupies
// its slot. Changing endpoints explicitly selects the new model's outlet.
export function setOutlet(wire, source) {
  if (isAudioDriver(source)) wire.outlet = 'audio'
  else delete wire.outlet
}

export function matchesOutlet(wire, source) {
  return wire.outlet === 'audio' ? isAudioDriver(source) : isOscillator(source)
}

export function freeOutput(part, source) {
  return part.wires?.find((w) => w.from === source.id && !w.to && matchesOutlet(w, source))
}

export function connected(wire, from, to) {
  return matchesOutlet(wire, from) && isOscillator(to)
}

// The endpoints are shared. A replacement must serve both strokes.
export function acceptsDriver(p, source, wire) {
  if (!canDrive(source, wire.link)) return false
  const port = wire.id + '.link'
  return Object.values(p.local).every((stroke) => canDrive(source, stroke[port]))
}

// the connection keeps its identity while either end is a different type of source.
export function audioGraph(part, dormant = false) {
  const nodes = new Map(part.sources.map((m) => [m.id, m]))
  const upstream = new Map(),
    downstream = new Map()
  const edges = []
  for (const wire of part.wires || []) {
    const from = nodes.get(wire.from),
      to = nodes.get(wire.to)
    if (!from || !to || (!dormant && !connected(wire, from, to))) continue
    if (!upstream.has(to)) upstream.set(to, [])
    if (!downstream.has(from)) downstream.set(from, [])
    upstream.get(to).push(from)
    downstream.get(from).push(to)
    edges.push({ wire, from, to })
  }
  return {
    edges,
    inputs: (m) => upstream.get(m) || [],
    outputs: (m) => downstream.get(m) || []
  }
}

export const inputsOf = (b, m) => audioGraph(b).inputs(m)
export const outputsOf = (b, m) => audioGraph(b).outputs(m)

// an explicitly selected oscillator wins. from an amp or effect, start
// with a carrier in the part receiving the new source.
export function inputTargets(part, focus) {
  const targets = part.sources.filter(isOscillator)
  const graph = audioGraph(part)
  const chosen =
    targets.find((m) => m.id === focus) ||
    targets.find((m) => !graph.outputs(m).length) ||
    targets[0]
  return { targets, chosen }
}

// keep the quick depth dial on its driver. at a fork put the amounts on
// individual receivers instead, provided each has just that one connection.
export function quickWire(b, m) {
  if (!canDrive(m) || !b.wires?.length) return
  const graph = audioGraph(b)
  const outputs = graph.outputs(m)
  if (outputs.length) return outputs.length === 1 ? wireBetween(b, m, outputs[0]) : null
  const inputs = graph.inputs(m)
  if (inputs.length === 1 && graph.outputs(inputs[0]).length > 1)
    return wireBetween(b, inputs[0], m)
}

// pitch can run against the audio direction. a loop in either relation is
// invalid, including one that would only appear on restoring an oscillator.
export function canFeed(part, source, target, mode) {
  if (!canDrive(source, mode) || !isOscillator(target) || source.id === target.id) return false
  const downstream = new Set([target.id])
  for (const id of downstream) {
    for (const wire of part.wires || []) {
      if (wire.from !== id || !wire.to) continue
      if (wire.to === source.id) return false
      downstream.add(wire.to)
    }
  }
  return true
}

export function canFollow(part, source, target) {
  if (!isOscillator(source) || !isOscillator(target)) return false
  const seen = new Set([source.id])
  for (let node = target; node; node = part.sources.find((m) => m.id === node.follows)) {
    if (seen.has(node.id)) return false
    seen.add(node.id)
    if (!node.follows) break
  }
  return true
}

export function addWire(p, part, source, target, values = {}) {
  if (
    !part.sources.includes(source) ||
    !part.sources.includes(target) ||
    !canFeed(part, source, target, values.link)
  )
    throw Error('Choose an independent oscillator in this part')
  if (wireBetween(part, source, target)) throw Error('Already connected')
  if (part.wires?.length >= limits.routes) throw Error('No free connections')
  const wire = create('wire', uid(p), '', { ...values, from: source.id, to: target.id })
  setOutlet(wire, source)
  ;(part.wires ||= []).push(wire)
  return wire
}

// exchanging either end of a tuning link can put it to sleep.
// a copied or moved sound should still be able to wake it up.
function pitchPairs(part, dormant = false) {
  const pairs = []
  for (const m of part.sources) {
    if (m.follows) pairs.push([m.id, m.follows])
    if (!dormant) continue
    for (const saved of Object.values(m.variants || {})) {
      if (saved.follows) pairs.push([m.id, saved.follows])
      for (const id of saved.followers || []) pairs.push([id, m.id])
    }
  }
  return pairs
}

export function hitSource(part, take) {
  const source = take.triggerFrom && part.sources.find((m) => m.id === take.triggerFrom)
  if (isImpactSource(source)) return source
}

// A portable sound keeps the links restored by a model exchange.
// The scope only needs the live pitch references and grain triggers.
export function sourcePairs(part, dormant = true) {
  const pairs = pitchPairs(part, dormant)
  for (const m of part.sources) {
    const input = dormant ? m.triggerFrom || m.variants?.take?.triggerFrom : hitSource(part, m)?.id
    if (input) pairs.push([m.id, input])
  }
  return pairs
}

function references(part, playing, pairs) {
  const needed = new Set(playing.map((m) => m.id))
  for (const id of needed) for (const [child, parent] of pairs) if (child === id) needed.add(parent)
  return [...needed].slice(playing.length).map((id) => part.sources.find((m) => m.id === id))
}

export const pitchReferences = (part, playing) => references(part, playing, pitchPairs(part))
export const sourceReferences = (part, playing) => references(part, playing, sourcePairs(part))

function upstream(graph, root) {
  const keep = new Set([root])
  for (const m of keep) for (const input of graph.inputs(m)) keep.add(input)
  return keep
}

// a shared driver appears once in the browser. its complete ancestry still
// counts towards each independent borrowing operation.
export function sourceTree(part, root) {
  const graph = audioGraph(part)
  const stored = audioGraph(part, true)
  const rows = [],
    seen = new Set()
  function visit(source, target, depth) {
    if (seen.has(source)) return
    seen.add(source)
    const inputs = [...upstream(stored, source)]
    const nodes = [...inputs, ...sourceReferences(part, inputs)]
    rows.push({
      source,
      target,
      depth,
      size: nodes.length,
      insertCount: modulationNodes(nodes).length
    })
    for (const input of graph.inputs(source)) visit(input, source, depth + 1)
  }
  if (root) visit(root, null, 0)
  else for (const node of part.sources) if (!graph.outputs(node).length) visit(node, null, 0)
  return rows
}

export function inputTree(part, root, dormant = false) {
  const keep = upstream(audioGraph(part, dormant), root)
  return part.sources.filter((m) => keep.has(m))
}

// both the live scope and a captured cycle need the same upstream voices.
// a pitch reference participates in tuning without feeding the oscillator.
export function oscillatorInputs(part, root) {
  const graph = audioGraph(part)
  const sources = upstream(graph, root)
  const playing = part.sources.filter((m) => sources.has(m))
  const inputs = playing.filter((m) => m !== root)
  const links = graph.edges.filter(({ to }) => sources.has(to)).map(({ wire }) => wire)
  const pairs = sourcePairs(part, false)
  const follows = pairs.some(([a, b]) => a === root.id || b === root.id)
  return {
    coupled: !!(inputs.length || follows || graph.outputs(root).length),
    driven: inputs.length > 0,
    dry: references(part, [root], pairs),
    inputs: [...inputs, ...references(part, playing, pairs), ...links]
  }
}

export function inputUnits(index) {
  const mode = audioLinks[index]
  return mode.range ? scaledUnit(mode.unit, mode.range / 100) : null
}

// At full Ring the carrier falls silent between strikes.
export function inputDepth(mode) {
  const role = audioLinks[mode]
  return role.clock || role.id === 'ring' ? 100 : defs.wire.depth.initial
}

export const cyclePhase = (percent) => percent - 100 * Math.floor(percent / 100)

export const companionTone = { width: 0, level: 40 }

const newClock = { kind: 'osc', name: 'Clock' }

// a silent clock supplies only crossings. the choice of a waveform
// matters once the source is audible or drives another input.
export function inputOptions(mode, kinds) {
  if (audioLinks[mode]?.clock) return [newClock]
  kinds ??= audioLinks[mode]?.samples ? [...oscillators, ...audioDrivers] : oscillators
  return kinds.map((kind) => ({ kind, name: labels[kind] }))
}

// new drivers follow the played key at a clean octave, without doubling.
// the sync master runs below the key to leave room between resets.
export function inputSettings(kind, mode, { input, depth } = {}) {
  const role = audioLinks[mode]
  if (!canDrive({ kind }, mode) || !role) throw Error('Choose a compatible input')
  const wire = { link: mode, depth: depth ?? inputDepth(mode) }
  if (isAudioDriver({ kind })) return { source: {}, wire }
  const source = { ratio: role.clock ? 0.5 : 2, width: 0 }
  if (kind === 'osc') source.shape = 0
  const target = { ...companionTone }
  if (!role.clock) {
    if (kind === 'osc') target.shape = 0
    return { source, wire, target }
  }

  // the window makes a new clock audible at a pure octave. when adding
  // a receiver, start a soft lock near its edge and a hard reset midway.
  if (input) {
    wire.window = 50
    source.name = newClock.name
  }
  target.ratio = role.id === 'pull' ? 2.11 : 1.5
  return { source, wire, target }
}

// follow a single stream through the focused oscillator. stop at a fork
// instead of silently choosing one of its destinations.
function trace(graph, focus) {
  if (!canDrive(focus)) return []
  const steps = [{ node: focus, inputs: graph.inputs(focus) }]
  while (steps[0].inputs.length === 1) {
    const node = steps[0].inputs[0]
    steps.unshift({ node, inputs: graph.inputs(node) })
    if (graph.outputs(node).length > 1) break
  }
  let outputs = graph.outputs(focus)
  while (outputs.length === 1) {
    const node = outputs[0]
    steps.push({ node, inputs: graph.inputs(node) })
    outputs = graph.outputs(node)
  }
  return steps
}

export const oscillatorPath = (b, focus) => trace(audioGraph(b), focus)

export function oscillatorLines(b, focus) {
  const graph = audioGraph(b)
  const byOutput = new Map()
  const connected = new Set()
  const selected = trace(graph, focus)
  for (const m of b.sources) {
    if (graph.outputs(m).length || !graph.inputs(m).length) continue
    const steps = selected.at(-1)?.node === m ? selected : trace(graph, m)
    byOutput.set(m, steps)
    for (let i = 1; i < steps.length; i++)
      connected.add(wireBetween(b, steps[i - 1].node, steps[i].node))
  }
  const branches = graph.edges.filter(({ wire }) => !connected.has(wire))
  return { byOutput, branches, graph }
}
