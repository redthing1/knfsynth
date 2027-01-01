import {
  defs,
  synths,
  effects,
  effectsFor,
  feedbackPaths,
  mixers,
  labels,
  modulators,
  motionOutputs,
  motionTargets,
  bipolarSources,
  fixed,
  routeScale,
  routeDepth
} from '../../knf/patch/catalog.js'

import { outletName } from './outlets.js'

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
const uid = (p) => 'n' + ++p.serial
// Mixers own named returns. A feedback path belongs to its processor
// directly, without an extra fader inside the loop.
export function pathsOf(stage) {
  if (feedbackPaths[stage.kind] && stage.fx) return [stage]
  return mixers.includes(stage.kind) ? stage.lanes : []
}
function chainNodes(fx) {
  if (!fx.some((m) => m.lanes || m.fx?.length)) return fx
  const nodes = []
  for (const stage of fx) {
    nodes.push(stage)
    for (const lane of pathsOf(stage)) {
      if (lane !== stage) nodes.push(lane)
      if (lane.fx?.length) nodes.push(...chainNodes(lane.fx))
    }
  }
  return nodes
}

// a source's modulation path owns regular inserts but never joins the amp path.
export function modulationNodes(sources) {
  const nodes = []
  for (const source of sources) if (source.modFx) nodes.push(...source.modFx)
  return nodes
}

export function insertNodes(owner) {
  if (!owner.sources) return chainNodes(owner.bus)
  return [...modulationNodes(owner.sources), ...chainNodes(owner.fx || [])]
}

function groupMixer(owner) {
  const first = (owner.fx || owner.bus)[0]
  return first?.kind === 'groups' ? first : null
}

// only the first mixer can separate the original signals. a copy can
// rejoin the common chain at any subsequent mixer.
function sendTargets(p) {
  return p.bus.flatMap((m) => (m.kind === 'groups' ? m.lanes : []))
}

// a split counts as one stage. individual source paths always meet
// before the envelope, independent of where it sits in the series.
function signalChain(b) {
  const line = b.fx.slice()
  line.splice((b.preAmp ?? 0) + (groupMixer(b) ? 1 : 0), 0, b.amp)
  return line
}
const afterSources = (b) => signalChain(b).find((m) => m.kind !== 'groups')
const constituents = (p) => [
  ...p.sources,
  ...(p.wires || []),
  ...insertNodes(p),
  p.amp,
  ...(p.sends || [])
]
const modules = (p) => [
  ...p.pads,
  ...p.parts.flatMap((b) => [b, ...constituents(b)]),
  ...p.mods,
  ...chainNodes(p.bus),
  p.main
]
// A control output belongs to the effect slot, including when another
// model occupies it. Only active outputs appear in the source picker.
const parkedOutput = (m) =>
  m?.variants && Object.values(m.variants).find((v) => motionOutputs[v.kind])
function motionSource(m) {
  const model = motionOutputs[m?.kind] ? m : parkedOutput(m)
  if (!model) return m
  const output = motionOutputs[model.kind]
  const name =
    model.name === labels[model.kind] ? output.name : model.name + ' · ' + output.name.toLowerCase()
  return {
    id: m.id,
    kind: 'input',
    name: model === m ? name : name + ' (parked)',
    color: output.color,
    on: model === m ? m.on : 0
  }
}
const isSource = (m) => motionSource(m)?.kind === 'input' || modulators.includes(m?.kind)
const emitters = (p, saved = false) =>
  chainNodes(p.bus).filter((m) => motionOutputs[m.kind] || (saved && parkedOutput(m)))
const signals = (p, saved) => [...fixed, ...p.mods, ...emitters(p, saved).map(motionSource)]
const all = (p) => [...modules(p), ...p.links, ...fixed, p.seq, ...p.seq.events]
const lookup = (p, id) => all(p).find((o) => o.id === id)
const partOf = (p, id) =>
  p.parts.find((b) => b.id === id || constituents(b).some((m) => m.id === id))
const paths = (p, src) => p.links.filter((r) => r.from === src || r.via === src)
export function usesControls(p, ids) {
  const refers = (path) => path && ids.has(path.split('.')[0])
  return (
    p.links.some((link) => ids.has(link.to)) ||
    p.automation?.some(refers) ||
    p.views?.some((view) => view.fields.some(refers)) ||
    Object.values(p.local).some((fields) => Object.keys(fields).some(refers))
  )
}

export function soleTarget(p, id) {
  const links = paths(p, id)
  if (links.length === 1 && links[0].from === id) return links[0]
}

const incoming = (p, to, k) => p.links.filter((l) => l.to === to && (!k || l.key === k))
const partTypes = new Set([
  ...synths,
  ...effectsFor(true),
  ...mixers,
  'lane',
  'amp',
  'feed',
  'wire'
])
const audioTypes = new Set([...partTypes, ...effects, ...mixers, 'main'])
export const dockedTargets = new Set([...motionTargets, 'pad'])
const targetTypes = new Set([...audioTypes, ...dockedTargets])
const destinations = (p) => modules(p).filter((m) => targetTypes.has(m.kind))
// Only the shared audio path has to choose one response for the whole chord.
export const followsChord = (p, m) => audioTypes.has(m.kind) && !partOf(p, m.id)
const bipolar = (m) =>
  bipolarSources.includes(m?.kind) || m?.id === 'random' || m?.id === 'stackIndex'
const address = (obj, key) => obj.id + '.' + key
const field = (obj, key, overrides) => overrides?.[address(obj, key)] ?? obj[key]
const read = (p, obj, key, scope) => field(obj, key, scope && p.local[scope])

function write(p, obj, key, value, scope) {
  if (!scope) {
    obj[key] = value
    return
  }
  const id = address(obj, key)
  const locals = (p.local[scope] ||= {})
  if (value === obj[key]) delete locals[id]
  else locals[id] = value
}

function partEnabled(b, overrides) {
  const on = (m) => field(m, 'on', overrides)
  return !!(on(b) && on(b.amp) && b.sources.some(on))
}

function spec(p, m, k) {
  if (m.kind === 'route' && k === 'scale' && bipolar(lookup(p, m.from))) return routeScale
  if (m.kind === 'route' && k === 'amount') {
    const t = defs[lookup(p, m.to)?.kind]?.[m.key]
    if (!t?.span) throw new Error('Missing destination')
    return routeDepth(t)
  }
  const d = defs[m.kind]?.[k]
  if (!d) return
  return m.kind === 'macro' && k === 'value' ? { ...d, name: m.name } : d
}

// A Sample keeps its launch connection when switching readers.
export function grainPlayers(part, source) {
  return part.sources.filter((m) => m.kind === 'take' && (!source || m.triggerFrom === source.id))
}

export function hitReaders(p, part, source) {
  return [...grainPlayers(part, source), ...p.mods.filter((m) => m.triggerFrom === source.id)]
}

export function wireName(from, to) {
  return from.name + ' → ' + (to?.name || 'Unpatched')
}

// a two-line destination can show the part separately from the control.
export function controlTitle(p, m, k) {
  if (m.kind === 'route') {
    const source = motionSource(lookup(p, m.from))
    const destination = title(p, lookup(p, m.to), m.key)
    const control = k && k !== 'amount' ? ' · ' + spec(p, m, k).name : ''
    const name = source.name + ' → ' + destination + control
    return { owner: '', field: name, name }
  }
  const b = partOf(p, m.id),
    cap = spec(p, m, k)?.name
  const input = m.kind === 'feed' && m.from ? outletName(lookup(p, m.from), m.outlet) : ''
  const name =
    m.kind === 'wire'
      ? wireName(lookup(p, m.from), lookup(p, m.to))
      : m.kind === 'feed'
        ? lookup(p, m.to)?.name
        : m.name
  const owner = b && m !== b && name !== b.name ? b.name : ''
  const field = [input, m.kind === 'macro' && cap ? '' : name, cap].filter(Boolean).join(' · ')
  return { owner, field, name: owner ? owner + ' · ' + field : field }
}

function title(p, m, k) {
  return controlTitle(p, m, k).name
}

// history owns the timing and order of the frames. an edit replaces
// one period, so unchanged sample buffers can safely outlive the gesture.
const periods = new WeakSet()
const copy = (value) => clone(value, false)
export const snapshot = (value) => clone(value, true)
function clone(value, share) {
  if (!value || typeof value !== 'object') return value

  if (Array.isArray(value)) {
    const row = value.slice()
    for (let i = 0; i < row.length; i++) {
      if (typeof row[i] === 'object') row[i] = clone(row[i], share)
    }
    return row
  }

  const result = { ...value }
  for (const key of Object.keys(value)) {
    if (value[key] === undefined) delete result[key]
    else if (share && key === 'samples' && Array.isArray(value[key])) {
      // even freezing the same long array twice can walk every sample.
      if (!periods.has(value[key])) periods.add(Object.freeze(value[key]))
    } else if (typeof value[key] === 'object') result[key] = clone(value[key], share)
  }
  return result
}

function applyStroke(nodes, fields) {
  if (!fields) return
  const byId = new Map(nodes.map((m) => [m.id, m]))
  for (const [address, value] of Object.entries(fields)) {
    const [id, key] = address.split('.')
    const node = byId.get(id)
    if (node) node[key] = typeof value === 'object' ? copy(value) : value
  }
}

// a per-stroke edit can become a shared setting when a sound changes
// context. honour the same stroke when a parked engine is restored.
function flattenStroke(nodes, scope, fields) {
  applyStroke(nodes, fields)
  const parked = []
  for (const node of nodes) {
    for (const v of Object.values(node.variants || {})) {
      applyStroke([v, ...v.parked], v.locals[scope])
      v.locals = {}
      parked.push(...v.parked)
    }
  }
  return parked
}

function unique(names, name) {
  if (!names.some((t) => t.name === name)) return name
  let i = 2
  const first = name.replace(/ \d+$/, '')
  while (names.some((t) => t.name === first + ' ' + i)) i++
  return first + ' ' + i
}

export {
  uid,
  chainNodes,
  groupMixer,
  sendTargets,
  signalChain,
  afterSources,
  clamp,
  all,
  modules,
  motionSource,
  parkedOutput,
  isSource,
  emitters,
  signals,
  constituents,
  lookup,
  partOf,
  paths,
  incoming,
  partTypes,
  audioTypes,
  targetTypes,
  destinations,
  bipolar,
  address,
  field,
  read,
  write,
  partEnabled,
  spec,
  title,
  copy,
  unique,
  flattenStroke
}
