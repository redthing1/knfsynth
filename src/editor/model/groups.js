import { separated, bandName, connectBand, reunite } from './outlets.js'
import { labels, limits } from '../../knf/patch/catalog.js'
import { chain, insert } from './chain.js'
import { clean } from './cleanup.js'
import { create } from './create.js'
import {
  chainNodes,
  groupMixer as mixer,
  sendTargets,
  uid,
  unique,
  partOf,
  signalChain
} from './patch.js'

// a mixer groups either sources before one amp or parts on the shared
// bus. only the latter can receive sends.
const parent = (p, lane) => partOf(p, lane.id) || p
const children = (owner) => owner.sources || owner.parts
const lanes = (p) => mixer(p)?.lanes || []
const destination = (p, b) => lanes(p).find((lane) => lane.id === b.output)
const members = (p, lane) => children(p).filter((b) => (b.output || '') === (lane?.id || ''))
const bandTarget = (b, m) => lanes(b).find((l) => l.id === m.bandOutput)
const bandMembers = (b, lane) =>
  (b.sources || []).filter((m) => separated(m) && m.bandOutput === (lane?.id || ''))

// a saved engine owns its second outlet until that engine is restored.
function savedBands(owner, lane) {
  const outputs = []
  for (const node of owner.sources || [])
    for (const saved of Object.values(node.variants || {}))
      if (saved.bandOutput === lane.id) outputs.push({ node, saved })
  return outputs
}

function assignBand(b, m, lane) {
  check(b, [m], lane)
  connectBand(m, lane)
}

function addBand(p, b, m, name) {
  check(b, [m])
  if (!bandName(m)) throw Error('This source has one output')
  return add(p, [], name, { owner: b, bands: [m] })
}

const feed = (b, lane, { from, outlet } = {}) =>
  b.sends?.find((m) => m.to === lane.id && m.from === from && m.outlet === outlet)
const connections = (p, lane) =>
  (p.parts || []).flatMap((b) => (b.sends || []).filter((m) => m.to === lane.id))
const senders = (p, lane) => (p.parts || []).filter((b) => feed(b, lane))
const canAdd = (p, effects = 0, stage = mixer(p)) =>
  chainNodes(p.fx || p.bus).length + (stage ? 1 : 2) + effects <= (p.fx ? limits.chain : limits.bus)

const targets = (p) => (p.sources ? lanes(p) : sendTargets(p))
const later = (p, lane) => !p.sources && !lanes(p).includes(lane)
function check(p, parts, lane) {
  if (lane && !targets(p).includes(lane)) throw Error('Unknown output group')
  if (parts.some((b) => !children(p).includes(b))) throw Error('Unknown group input')
}

function output(b, lane) {
  if (lane) b.output = lane.id
  else delete b.output
}

function assign(p, parts, lane) {
  check(p, parts, lane)
  if (lane && later(p, lane)) throw Error('Only sends can join after a processor')
  const replacing = lane && parts.some((b) => feed(b, lane))
  for (const b of parts) {
    output(b, lane)
    reunite(b)
  }
  if (replacing) clean(p)
}

// a part send follows the final insert, even when the amp moves.
// a source send leaves before the inserts and keeps the note envelope.
function origin(b, send) {
  return send.from ? b.sources.find((m) => m.id === send.from) : signalChain(b).at(-1)
}

function send(p, b, lane, settings = {}) {
  check(p, [b], lane)
  if (!lane || (!settings.from && b.output === lane.id))
    throw Error('Choose a different group for the send')
  if (settings.from && !b.sources.some((m) => m.id === settings.from))
    throw Error('Choose a source in this part')
  const existing = feed(b, lane, settings)
  if (existing) return existing
  if (b.sends?.length >= limits.bus) throw Error('No free sends on ' + b.name)
  const m = create('feed', uid(p), labels.feed, { ...settings, to: lane.id })
  b.sends ??= []
  b.sends.push(m)
  return m
}

function accepts(b, lane, input, moving) {
  if (!input.from && lane.id === b.output) return false
  const existing = feed(b, lane, input)
  return !existing || existing === moving
}

const available = (p, b, input = {}) => targets(p).filter((lane) => accepts(b, lane, input))

// Reconnect the same wire so both strokes, control lanes and depths travel with it.
function move(p, b, m, lane, input = m) {
  check(p, [b], lane)
  if (!b.sends?.includes(m) || !accepts(b, lane, input, m))
    throw Error('Choose an unused output group')
  const { from, outlet } = input
  if (from && !b.sources.some((source) => source.id === from))
    throw Error('Choose a source in this part')
  if (from) m.from = from
  else delete m.from
  if (outlet) m.outlet = outlet
  else delete m.outlet
  m.to = lane.id
  return m
}

function setMembers(
  p,
  lane,
  parts,
  copies = senders(p, lane),
  bands = bandMembers(parent(p, lane), lane)
) {
  const owner = parent(p, lane)
  check(owner, [...parts, ...copies, ...bands], lane)
  if (parts.length && later(owner, lane)) throw Error('Only sends can join after a processor')
  if (owner !== p && copies.length) throw Error('Only parts have sends')
  const main = new Set(parts)
  const aux = new Set(copies)
  const split = new Set(bands)
  for (const b of children(owner)) {
    if (main.has(b)) output(b, lane)
    else if (b.output === lane.id) output(b, null)
    if (owner !== p) {
      if (split.has(b)) connectBand(b, lane)
      else if (b.bandOutput === lane.id) connectBand(b, null)
      continue
    }
    if (!main.has(b) && aux.has(b)) send(p, b, lane)
    else if (feed(b, lane)) b.sends = b.sends.filter((m) => m.from || m.to !== lane.id)
  }
  clean(p)
}

function setTaps(p, lane, selected) {
  const keep = new Set(selected.map(({ part, input }) => feed(part, lane, input)))
  for (const b of p.parts)
    if (b.sends) b.sends = b.sends.filter((m) => !m.from || m.to !== lane.id || keep.has(m))
  for (const { part, input } of selected) send(p, part, lane, input)
  clean(p)
}

function add(p, parts, name, options = {}) {
  const { owner = p, copies = [], bands = [], end = false } = options
  let stage = options.stage ?? (end ? returnStage(p) : mixer(owner))
  if (!canAdd(owner, 0, stage)) throw Error('No free inserts')
  check(owner, [...parts, ...copies, ...bands])
  const fx = owner.fx || owner.bus
  if (!stage) {
    const title = end ? 'Returns' : owner === p ? labels.groups : 'Sources'
    stage = create('groups', uid(p), unique(chainNodes(fx), title))
    fx.splice(end ? fx.length : 0, 0, stage)
  } else if (!fx.includes(stage) || stage.kind !== 'groups') throw Error('Unknown mixer')
  const prefix = owner === p ? 'Group ' : 'Path '
  const lane = chain.addPath(p, stage, name || prefix + (stage.lanes.length + 1), 100)
  setMembers(p, lane, parts, copies, bands)
  return lane
}

function returnStage(p) {
  const last = p.bus.at(-1)
  return last?.kind === 'groups' ? last : null
}

function addReturn(p, name, copies = [], effect) {
  const lane = add(p, [], name, { copies, end: true })
  if (effect) insert(p, lane, effect, { mix: 100 })
  return lane
}

function remove(p, lane) {
  const { stage, fx, index } = chain.locate(p, lane) || {}
  if (stage?.kind !== 'groups') throw Error('Unknown output group')
  stage.lanes.splice(stage.lanes.indexOf(lane), 1)
  if (!stage.lanes.length) fx.splice(index, 1)
  clean(p)
}

export const groups = {
  parent,
  children,
  mixer,
  lanes,
  targets,
  later,
  destination,
  bandMembers,
  savedBands,
  bandTarget,
  assignBand,
  addBand,
  members,
  origin,
  feed,
  senders,
  connections,
  available,
  accepts,
  move,
  canAdd,
  returnStage,
  addReturn,
  assign,
  send,
  add,
  addSources: (p, part, sources, name) => add(p, sources, name, { owner: part }),
  setMembers,
  setTaps,
  remove
}
