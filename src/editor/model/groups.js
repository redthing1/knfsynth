import { separated, bandName, portName, connectBand, reunite } from './outlets.js'
import { labels, limits } from '../../knf/patch/catalog.js'
import { chain } from './chain.js'
import { clean } from './cleanup.js'
import { create } from './create.js'
import { chainNodes, groupMixer as mixer, uid, unique, partOf } from './patch.js'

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

// each row in the path picker describes one independently assignable output.
function ports(owner) {
  return children(owner).flatMap((m) => {
    const main = { node: m, name: portName(m), output: m.output }
    if (!separated(m)) return [main]
    return [main, { node: m, name: portName(m, true), band: true, output: m.bandOutput }]
  })
}

function assignBand(b, m, lane) {
  check(b, [m], lane)
  connectBand(m, lane)
}

function addBand(p, b, m, name) {
  check(b, [m])
  if (!bandName(m)) throw Error('This source has one output')
  return add(p, [], name, [], b, [m])
}

const feed = (b, lane) => b.sends?.find((m) => m.to === lane.id)
const senders = (p, lane) => (p.parts || []).filter((b) => feed(b, lane))
const canAdd = (p, effects = 0) =>
  chainNodes(p.fx || p.bus).length + (mixer(p) ? 1 : 2) + effects <=
  (p.fx ? limits.chain : limits.bus)

function check(p, parts, lane) {
  if (lane && !lanes(p).includes(lane)) throw Error('Unknown output group')
  if (parts.some((b) => !children(p).includes(b))) throw Error('Unknown group input')
}

function output(b, lane) {
  if (lane) b.output = lane.id
  else delete b.output
}

function assign(p, parts, lane) {
  check(p, parts, lane)
  const replacing = lane && parts.some((b) => feed(b, lane))
  for (const b of parts) {
    output(b, lane)
    reunite(b)
  }
  if (replacing) clean(p)
}

function send(p, b, lane, settings = {}) {
  check(p, [b], lane)
  if (!lane || b.output === lane.id) throw Error('Choose a different group for the send')
  const existing = feed(b, lane)
  if (existing) return existing
  const m = create('feed', uid(p), labels.feed, { ...settings, to: lane.id })
  b.sends ??= []
  b.sends.push(m)
  return m
}

const available = (p, b) => lanes(p).filter((lane) => lane.id !== b.output && !feed(b, lane))

function move(p, b, m, lane) {
  check(p, [b], lane)
  if (!b.sends?.includes(m) || !available(p, b).includes(lane))
    throw Error('Choose an unused output group')
  m.to = lane.id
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
    else if (feed(b, lane)) b.sends = b.sends.filter((m) => m.to !== lane.id)
  }
  clean(p)
}

function add(p, parts, name, copies = [], owner = p, bands = []) {
  if (!canAdd(owner)) throw Error('No free inserts')
  check(owner, [...parts, ...copies, ...bands])
  const fx = owner.fx || owner.bus
  if (!mixer(owner)) {
    const title = unique(chainNodes(fx), owner === p ? labels.groups : 'Sources')
    fx.unshift(create('groups', uid(p), title))
  }
  const stage = mixer(owner)
  const prefix = owner === p ? 'Group ' : 'Path '
  const lane = chain.addPath(p, stage, name || prefix + (stage.lanes.length + 1), 100)
  setMembers(p, lane, parts, copies, bands)
  return lane
}

function remove(p, lane) {
  const owner = parent(p, lane)
  const rows = lanes(owner)
  const index = rows.indexOf(lane)
  if (index < 0) throw Error('Unknown output group')
  rows.splice(index, 1)
  if (!rows.length) (owner.fx || p.bus).shift()
  clean(p)
}

export const groups = {
  parent,
  children,
  mixer,
  lanes,
  destination,
  ports,
  bandMembers,
  bandTarget,
  assignBand,
  addBand,
  members,
  feed,
  senders,
  available,
  move,
  canAdd,
  assign,
  send,
  add,
  addSources: (p, part, sources, name) => add(p, sources, name, [], part),
  setMembers,
  remove
}
