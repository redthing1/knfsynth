import { labels, limits } from '../../knf/patch/catalog.js'
import { chain } from './chain.js'
import { clean } from './cleanup.js'
import { create } from './create.js'
import { chainNodes, groupMixer as mixer, uid, unique } from './patch.js'

// a part has one main output. a send taps the same signal without
// moving it. derive both lists from the parts when looking upstream.
const lanes = (p) => mixer(p)?.lanes || []
const destination = (p, b) => lanes(p).find((lane) => lane.id === b.output)
const members = (p, lane) => p.parts.filter((b) => (b.output || '') === (lane?.id || ''))
const feed = (b, lane) => b.sends?.find((m) => m.to === lane.id)
const senders = (p, lane) => p.parts.filter((b) => feed(b, lane))
const canAdd = (p, effects = 0) =>
  chainNodes(p.bus).length + (mixer(p) ? 1 : 2) + effects <= limits.bus

function check(p, parts, lane) {
  if (lane && !lanes(p).includes(lane)) throw Error('Unknown output group')
  if (parts.some((b) => !p.parts.includes(b))) throw Error('Unknown part')
}

function output(b, lane) {
  if (lane) b.output = lane.id
  else delete b.output
}

function assign(p, parts, lane) {
  check(p, parts, lane)
  const replacing = lane && parts.some((b) => feed(b, lane))
  for (const b of parts) output(b, lane)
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

function setMembers(p, lane, parts, copies = senders(p, lane)) {
  check(p, [...parts, ...copies], lane)
  const main = new Set(parts)
  const aux = new Set(copies)
  for (const b of p.parts) {
    if (main.has(b)) output(b, lane)
    else if (b.output === lane.id) output(b, null)
    if (!main.has(b) && aux.has(b)) send(p, b, lane)
    else if (feed(b, lane)) b.sends = b.sends.filter((m) => m.to !== lane.id)
  }
  clean(p)
}

function add(p, parts, name, copies = []) {
  if (!canAdd(p)) throw Error('No free shared inserts')
  if (!mixer(p)) {
    const title = unique(chainNodes(p.bus), labels.groups)
    p.bus.unshift(create('groups', uid(p), title))
  }
  const stage = mixer(p)
  const lane = chain.addPath(p, stage, name || 'Group ' + (stage.lanes.length + 1), 100)
  setMembers(p, lane, parts, copies)
  return lane
}

function remove(p, lane) {
  const rows = lanes(p)
  const index = rows.indexOf(lane)
  if (index < 0) throw Error('Unknown output group')
  rows.splice(index, 1)
  if (!rows.length) p.bus.shift()
  clean(p)
}

export const groups = {
  mixer,
  lanes,
  destination,
  members,
  feed,
  senders,
  available,
  move,
  canAdd,
  assign,
  send,
  add,
  setMembers,
  remove
}
