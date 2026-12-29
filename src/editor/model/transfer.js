import {
  audioLinks,
  canDrive,
  defs,
  limits,
  oscillator,
  shapes,
  stackControls,
  stackTunes
} from '../../knf/patch/catalog.js'
import { chain } from './chain.js'
import { choke } from './choke.js'
import { contact } from './contact.js'
import { addPad } from './compose.js'
import { create } from './create.js'
import { addWire, inputTree, sourceReferences, wiresFrom } from './oscillators.js'
import { address, copy, incoming, unique, chainNodes } from './patch.js'
import { mainKey } from './scans.js'
import { capture, internalWires, restoreSelection } from './selection.js'

function captureParts(p, parts, scope, local) {
  const pad = parts[0]?.pad
  if (!parts.length || parts.some((b) => b.pad !== pad)) throw Error('Choose parts from one pad')
  return capture(p, { parts, local }, pad, scope)
}

function localParts(p, parts, scope = 'both') {
  return captureParts(p, parts, scope, true)
}

function copySource(p, part, node, scope = 'both') {
  const sources = inputTree(part, node, true)
  const root = sources.indexOf(node)
  if (root < 0) throw Error('Choose a source in this part')
  const wires = internalWires(part, sources)
  const outputs = wiresFrom(part, node)
  // retain one unambiguous depth gesture without importing the old receiver.
  if (outputs.length === 1) wires.push({ ...outputs[0], to: '' })

  // keep the timing and tuning of borrowed sources, including their
  // movements. don't also bring their direct sound into this mix.
  const refs = sourceReferences(part, sources)
  const driver =
    outputs.some((w) => w.to) || (node.kind === 'contact' && contact.receivers(part, node).length > 0)
  const selection = { sources: [...sources, ...refs], root, wires, driver }
  const data = capture(p, selection, part.pad, scope)
  if (refs.length) quietDirect(data, data.sources.slice(sources.length))
  return data
}

function copyInsert(p, processor, scope = 'both') {
  if (!chain.movable(processor)) throw Error('Choose an effect or a parallel chain')
  const { part } = chain.locate(p, processor)
  const ids = chain.drivers(chainNodes([processor]))
  if (!ids.size) return capture(p, { processor }, part?.pad || '', scope)

  // take one copy of each driver and its dependencies. only its pre-fader
  // signal belongs to this effect, even when the original was also audible.
  const sources = new Set()
  for (const m of part.sources)
    if (ids.has(m.id)) for (const item of inputTree(part, m, true)) sources.add(item)
  const playing = [...sources]
  const drivers = [...playing, ...sourceReferences(part, playing)]
  const wires = internalWires(part, playing)
  const bundle = capture(p, { processor, drivers, wires }, part.pad, scope)
  quietDirect(bundle, bundle.drivers)
  return bundle
}

// a destination belongs to this mixer. a matching id in another patch
// could be an entirely different group.
function copyParts(p, parts, scope = 'both') {
  const dry = parts.map((part) => {
    const b = { ...part }
    delete b.output
    delete b.sends
    return b
  })
  return captureParts(p, dry, scope, false)
}

function restoreSources(p, bundle, part, share = false) {
  const inputs = bundle.sources || bundle.drivers
  if (part.sources.length + inputs.length > limits.chain)
    throw Error('Not enough room for these sources')
  if ((part.wires?.length || 0) + (bundle.wires?.length || 0) > limits.routes)
    throw Error('No free connections')
  const data = restoreSelection(p, bundle, part.pad, share)
  if (data.wires?.length) (part.wires ||= []).push(...data.wires)
  return data
}

const independent = new Set([
  ...Object.keys(oscillator),
  ...Object.keys(stackControls),
  ...stackTunes,
  'spreadX',
  'spreadY',
  'sub'
])

// start from a fresh engine so no audio drivers or parked variants travel
// with the tone. both sources listen to the same movements at their own depths.
function addTone(p, part, source, scope) {
  const { kind, id } = source
  const keys = Object.keys(defs[kind]).filter((key) => !independent.has(mainKey(key)))
  const fields = new Set(keys)
  if (shapes[kind]) fields.add(shapes[kind].key)

  const tone = create(kind, id)
  for (const key of fields) tone[key] = source[key]
  const data = capture(p, { sources: [tone] }, part.pad, scope, fields)
  const [node] = restoreSources(p, data, part, true).sources
  part.sources.push(node)
  return node
}

// a pasted input keeps its own pitch and motion. the new connection belongs
// to the chosen receiver, even if an old id happens to occur in this patch.
function pasteSource(p, bundle, part, target, mode) {
  const original = bundle.sources[bundle.root]
  if (
    target &&
    (!part.sources.includes(target) ||
      !canDrive(original) ||
      !canDrive(target) ||
      !audioLinks[mode])
  )
    throw Error('Choose a receiving oscillator in the same part')

  const { sources, root, wires } = restoreSources(p, bundle, part)
  const node = sources[root]
  for (const m of sources) {
    m.name = unique(part.sources, m.name)
    part.sources.push(m)
  }
  if (target) {
    const wire = wires.find((w) => w.from === node.id && !w.to)
    if (wire) {
      wire.to = target.id
      wire.link = mode
      for (const fields of Object.values(p.local)) delete fields[address(wire, 'link')]
    } else wires.push(addWire(p, part, node, target, { link: mode }))
    if (!bundle.driver) quietDirect(p, sources)
  } else if (bundle.driver && !node.level && !incoming(p, node.id, 'level').length) {
    node.level = defs[node.kind].level.initial
  }

  return { node, sources, wires }
}

// turning a mixed branch into an input should never double it through the amp.
// keep its direct-level assignments available for the player to turn back on.
function quietDirect(p, sources) {
  const ids = new Set(sources.map((m) => m.id))
  const direct = p.links.filter((l) => ids.has(l.to) && l.key === 'level')
  for (const m of sources) m.level = 0
  for (const link of direct) link.on = 0
  for (const fields of Object.values(p.local || p.strokes)) {
    for (const m of sources) delete fields[address(m, 'level')]
    for (const l of direct) delete fields[address(l, 'on')]
  }
}

function pasteInsert(p, bundle, target, index) {
  const part = target && target.kind !== 'part' ? chain.locate(p, target).part : target
  if (part && chain.stereoOnly(bundle.processor))
    throw Error(bundle.processor.name + ' needs the shared stereo output')

  if (bundle.drivers && !part) throw Error('Filter FM needs a part')
  const { processor, drivers } = bundle.drivers
    ? restoreSources(p, bundle, part)
    : restoreSelection(p, bundle, part?.pad)
  for (const m of drivers || []) {
    m.name = unique(part.sources, m.name)
    part.sources.push(m)
  }
  const neighbours = chainNodes(part?.fx || p.bus).slice()
  for (const node of chainNodes([processor])) {
    node.name = unique(neighbours, node.name)
    neighbours.push(node)
  }
  chain.put(p, target?.fx || p.bus, processor, index)
  return processor
}

function paste(p, bundle, pad = '', share = false) {
  const { parts } = restoreSelection(p, bundle, pad, share)
  for (const part of parts) {
    part.name = unique(
      p.parts.filter((b) => b.pad === pad),
      part.name
    )
    part.pad = pad
    p.parts.push(part)
  }
  return parts[0]
}

function copyPad(p, d, { local = false } = {}) {
  const capture = local ? localParts : copyParts
  return {
    ...capture(
      p,
      p.parts.filter((b) => b.pad === d.id)
    ),
    pad: copy(d)
  }
}

function nextKey(p, start = 36) {
  const used = new Set(p.pads.map((d) => d.key))
  for (let i = 0; i < 97; i++) {
    const key = 12 + ((start - 12 + i) % 97)
    if (!used.has(key)) return key
  }
  throw Error('No free key')
}

function pastePad(p, data, share = false) {
  const d = data.pad
  const pad = addPad(p, d.name, nextKey(p, d.key), d.main, d.alt)
  choke.set(pad, d.choke, d.chokeMode)
  for (const k of Object.keys(defs.pad)) pad[k] = d[k]
  paste(p, data, pad.id, share)
  return pad
}

export {
  localParts,
  copyParts,
  paste,
  copyPad,
  pastePad,
  nextKey,
  copySource,
  addTone,
  restoreSources,
  pasteSource,
  copyInsert,
  pasteInsert
}
