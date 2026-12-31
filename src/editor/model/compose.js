import { clean } from './cleanup.js'
import { publishMacro } from './automation.js'
import { addWire } from './oscillators.js'
import {
  labels,
  defs,
  blendOperation,
  motionProcessors,
  scanMode,
  triggerPort,
  triggersContour,
  operations,
  routeModes,
  strikeMaps,
  colors,
  isOscillator,
  impactSources,
  canDrive,
  limits
} from '../../knf/patch/catalog.js'
import { blockedSources, copyMovement, pasteMovement } from './movements.js'
import { fitShape } from './step_scale.js'
import { initialDepth } from './assignment.js'
import { create } from './create.js'
import { chain, insert } from './chain.js'
import { groups } from './groups.js'
import {
  uid,
  copy,
  incoming,
  bipolar,
  followsChord,
  motionSource,
  address,
  signals,
  lookup,
  unique,
  partOf,
  spec,
  targetTypes,
  read as patchRead
} from './patch.js'

// Structure edits act on plain patch data. Views reference IDs only.
function addMod(p, kind = 'env', name, options = {}) {
  const m = create(kind, uid(p), unique(p.mods, name || labels[kind]), {
    color: colors[p.mods.length % colors.length],
    ...options
  })
  p.mods.push(m)
  publishMacro(p, m)
  return m
}

function addPart(p, kind = 'osc', name = '', pad = '', src = {}, amp = {}) {
  const b = create('part', uid(p), unique(p.parts, name || 'Part'), { pad })
  b.amp = create('amp', uid(p), 'Amp', {
    ...(impactSources.includes(kind) ? { a: 0.1 } : {}),
    ...(p.device === 'Drum' ? { d: 150, s: 0, length: 450, r: 45 } : {}),
    ...amp
  })
  p.parts.push(b)
  addSource(p, b, kind, src)
  return b
}

function addSource(p, b, kind = 'osc', options = {}, to, wire) {
  if (b.sources.length >= limits.chain) throw Error('No free sources')
  if (to && (!b.sources.includes(to) || !isOscillator(to) || !canDrive({ kind }, wire?.link)))
    throw Error('Choose a receiving oscillator in the same part')
  const m = create(
    kind,
    uid(p),
    unique(b.sources, labels[kind]),
    kind === 'take' && b.pad ? { track: 0, ...options } : options
  )
  b.sources.push(m)
  if (to) {
    addWire(p, b, m, to, wire)
    m.level = 0
  }
  return m
}

export function routeStart(p, node, key, { scope, from, amount, sourceKind } = {}) {
  const field = targetTypes.has(node?.kind) && spec(p, node, key)
  if (!field?.span) throw Error('This value has no modulation input')
  // one octave per octave with the base frequency at the middle key.
  if (amount == null && from === 'key' && field.logPitch)
    return { amount: limits.keySpan / 2, scale: 1 }

  const base = patchRead(p, node, key, scope)
  const kind = sourceKind ?? p.mods.find((m) => m.id === from)?.kind
  if (
    kind === 'steps' &&
    field === defs.body.position &&
    defs.body.strikeMap.options[patchRead(p, node, 'strikeMap', scope)] === strikeMaps.bars
  ) {
    // From an edge walk inwards. An interior strike can reach both ends
    // without moving the player's original point of contact.
    const edge = base === field.min || base === field.max
    const travel = base === field.max ? -field.span : Math.max(base - field.min, field.max - base)
    return { amount: amount ?? travel, scale: edge ? 0 : routeModes.convert }
  }
  // At the centre, a first source can travel all the way from A to B.
  // From either side start at the current setting and head across.
  if (node.kind === 'combine' && key === 'mix' && !incoming(p, node.id, key).length) {
    const source = from ? lookup(p, from) : { kind: sourceKind }
    const centred = base === field.initial
    const travel = base > field.initial ? field.min - base : field.max - base
    return { amount: amount ?? travel, scale: Number(bipolar(source) !== centred) }
  }
  const input =
    (node.kind === 'contour' && key === 'seek') ||
    key === 'trigger' ||
    (motionProcessors.includes(node.kind) && key === 'level')
  // Every trigger should be able to cross the threshold on its own.
  // Other operands start at full strength only for their first input.
  const trigger = key === 'trigger' || key === triggerPort(node)
  const direct =
    (node.kind === 'combine' || input) && !base && (trigger || !incoming(p, node.id, key).length)
  if (amount == null) {
    amount = direct ? field.span : initialDepth(field, base, kind)
  }
  return { amount, scale: direct && input && from && bipolar(lookup(p, from)) ? 1 : 0 }
}

function checkSources(p, node, ...sources) {
  const blocked = blockedSources(p, node)
  for (const id of sources) {
    if (!blocked.has(id)) continue
    if (id === 'stackIndex') throw Error('Stack position needs a part or a movement')
    throw Error('That would feed a movement back into itself')
  }
}

function route(p, src, target, key, amount, via = '', { scope, ...details } = {}) {
  const from = src.id || src,
    to = target.id || target
  const node = lookup(p, to)
  const start = routeStart(p, node, key, { scope, from, amount })
  const sources = signals(p)
  const canSend = (id) => sources.some((m) => m.id === id)
  if (!canSend(from) || (via && !canSend(via.id || via))) throw Error('Unknown modulation source')
  checkSources(p, node, from, via.id || via)
  const found = p.links.find((l) => l.from === from && l.to === to && l.key === key)
  if (found) return found
  const l = create('route', uid(p), 'Route', {
    from,
    to,
    key,
    ...start,
    via: via.id || via,
    ...details
  })
  p.links.push(l)
  return l
}

// A range change on the way in cancels the same change on the way out.
// Only remap explicit stroke overrides. Other strokes still inherit the base.
function reroute(p, link, source, change = 0) {
  link.from = source.id
  if (!change) return
  link.scale ^= change
  const key = address(link, 'scale')
  for (const stroke of Object.values(p.local)) {
    if (Object.hasOwn(stroke, key)) stroke[key] ^= change
  }
}

// Insert a processor before one connection. The destination owns its
// depth, bend, via source, automation address and both stroke settings.
function processResponse(p, link, kind = 'contour', drawing, scale) {
  const input = motionSource(lookup(p, link.from))
  const signed = bipolar(input)
  const reverse = signed && link.scale & routeModes.reverse
  const contour = kind === 'contour'
  const key = contour ? 'seek' : 'level'
  const name = drawing?.name ?? (contour ? input.name + ' curve' : labels[kind])
  const base = signed ? 50 : 0
  const depth = signed ? (reverse ? -50 : 50) : 100
  const shape = addMod(p, kind, name, { [key]: base })
  if (drawing && contour) {
    // Carry the phrase, leaving its original player and assignments behind.
    const { time, sync, threshold, gap, line } = drawing
    const mode = triggersContour(drawing) ? drawing.mode : scanMode
    Object.assign(shape, { mode, time, sync, threshold, gap, line: copy(line) })
  } else if (contour) {
    shape.mode = scanMode
    shape.line.held = [
      { at: 0, level: 0 },
      { at: 1, level: 1 }
    ]
    shape.line.loop = 0
  } else if (drawing && kind === 'steps') {
    // The ruler still describes the old input. Express each point through
    // the very same range conversion we put in front of the new row.
    const ruler =
      scale && !scale.idle
        ? {
            snap: scale.snap,
            write: (y) => base + (depth * scale.write(y)) / 100
          }
        : undefined
    Object.assign(shape, fitShape(kind, drawing, ruler))
  }
  route(p, input, shape, key, depth)
  reroute(p, link, shape, signed ? routeModes.convert | reverse : 0)
  return shape
}

function blendResponse(p, link, other, mix = defs.combine.mix.initial) {
  const a = motionSource(lookup(p, link.from))
  const b = motionSource(lookup(p, other))
  if (!b || b.id === a.id) throw Error('Choose a second source')
  checkSources(p, lookup(p, link.to), b.id)

  // Keep a plain wheel or envelope at 0…1. Centre both inputs if the
  // destination expects a signed source or must convert either stroke.
  const key = address(link, 'scale')
  const signed = bipolar(a) || !!link.scale || Object.values(p.local).some((row) => row[key])
  const scale = (m) => (signed !== bipolar(m) ? routeModes.convert : 0)
  const blend = addMod(p, 'combine', operations.blend, { operation: blendOperation, mix })
  route(p, a, blend, 'left', 100, '', { scale: scale(a) })
  route(p, b, blend, 'right', 100, '', { scale: scale(b) })
  reroute(p, link, blend, scale(a))
  return blend
}

function multiplyVia(p, link, factor) {
  if (!link.via) throw Error('Choose a depth source first')
  if (factor) checkSources(p, lookup(p, link.to), factor.id || factor)
  if (!factor) factor = addMod(p, 'macro', 'Depth', { value: 100 })
  const product = addMod(p, 'combine', 'Product', {
    operation: Object.keys(operations).indexOf('multiply')
  })
  route(p, link.via, product, 'left')
  route(p, factor, product, 'right')
  link.via = product.id
  return product
}

function addEvent(p, step, values = {}) {
  const e = create('event', uid(p), 'Strike', { step, pad: '', alt: false, holds: {}, ...values })
  p.seq.events.push(e)
  return e
}

function doublePattern(p) {
  const { seq } = p
  const second = seq.events.map((e) => ({ ...copy(e), id: uid(p), step: e.step + seq.steps }))
  seq.events.push(...second)
  seq.steps *= 2
}

function addPad(p, name, key, main = 'Centre', alt = 'Ghost', choke = '') {
  const pad = create('pad', uid(p), unique(p.pads, name), { key, note: key, main, alt, choke })
  p.pads.push(pad)
  return pad
}

function remove(p, m) {
  if (m.kind === 'lane' && groups.targets(groups.parent(p, m)).includes(m)) {
    groups.remove(p, m)
    return true
  }
  const b = partOf(p, m.id)
  if (chain.isInsert(m)) {
    const place = chain.locate(p, m)
    if (!place) return false
    chain.erase(p, place)
    clean(p)
    return true
  }
  const list = [p.parts, p.mods, p.links, p.seq.events, b?.sources, b?.sends, b?.wires].find((a) =>
    a?.includes(m)
  )
  if (
    !list ||
    (list === b?.sources && list.length < 2) ||
    (list === p.parts && p.parts.filter((t) => t.pad === b.pad).length < 2)
  )
    return false
  list.splice(list.indexOf(m), 1)
  clean(p)
  return true
}

function removePad(p, d) {
  if (p.pads.length <= 1 || !p.pads.includes(d)) return false
  p.pads.splice(p.pads.indexOf(d), 1)
  p.parts = p.parts.filter((b) => b.pad !== d.id)
  p.seq.events = p.seq.events.filter((e) => e.pad !== d.id)
  clean(p)
  return true
}
// A response carries its shape and secondary controller across units.
// The new amount is a fraction of the new destination's usable span.
function copyResponse(p, l, scope = '') {
  const span = spec(p, lookup(p, l.to), l.key).span
  const read = (k) => patchRead(p, l, k, scope)
  return {
    ...copyMovement(p, l.from, l.via),
    amount: read('amount') / span,
    scale: read('scale'),
    follow: read('follow'),
    curve: read('curve'),
    viaAmount: read('viaAmount')
  }
}

function responseValues(p, data, target, key) {
  return {
    amount: data.amount * spec(p, target, key).span,
    scale: data.scale,
    follow: followsChord(p, target) ? (data.follow ?? 0) : 0,
    viaAmount: data.viaAmount,
    curve: data.curve
  }
}

function pasteResponse(p, data, target, key) {
  const { source, via } = pasteMovement(p, data)
  const values = responseValues(p, data, target, key)
  const link = route(p, source, target, key, values.amount, via)
  return Object.assign(link, values, { via })
}

export { publish } from './automation.js'
export { replace } from './exchange.js'

export {
  uid,
  addMod,
  addPart,
  addSource,
  addPad,
  addEvent,
  doublePattern,
  insert,
  route,
  multiplyVia,
  blendResponse,
  processResponse,
  remove,
  clean,
  removePad,
  copyResponse,
  responseValues,
  pasteResponse
}
