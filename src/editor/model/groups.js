import { labels, limits } from '../../knf/patch/catalog.js'
import { chain } from './chain.js'
import { create } from './create.js'
import { chainNodes, uid, unique } from './patch.js'

// each part owns one destination. the list on a return is always read
// from those choices, including the implicit direct path.
const mixer = (p) => (p.bus[0]?.kind === 'groups' ? p.bus[0] : null)
const lanes = (p) => mixer(p)?.lanes || []
const destination = (p, b) => lanes(p).find((lane) => lane.id === b.output)
const members = (p, lane) => p.parts.filter((b) => (b.output || '') === (lane?.id || ''))
const canAdd = (p) => chainNodes(p.bus).length + (mixer(p) ? 1 : 2) <= limits.bus

function assign(p, parts, lane) {
  if (lane && !lanes(p).includes(lane)) throw Error('Unknown output group')
  if (parts.some((b) => !p.parts.includes(b))) throw Error('Unknown part')
  for (const b of parts) {
    if (lane) b.output = lane.id
    else delete b.output
  }
}

function add(p, parts, name) {
  if (!canAdd(p)) throw Error('No free shared inserts')
  if (!mixer(p)) {
    const title = unique(chainNodes(p.bus), labels.groups)
    p.bus.unshift(create('groups', uid(p), title))
  }
  const stage = mixer(p)
  const lane = chain.addPath(p, stage, name || 'Group ' + (stage.lanes.length + 1), 100)
  assign(p, parts, lane)
  return lane
}

function setMembers(p, lane, parts) {
  const next = new Set(parts)
  const out = members(p, lane).filter((b) => !next.has(b))
  assign(p, parts, lane)
  assign(p, out, null)
}

function remove(p, lane) {
  const rows = lanes(p)
  const index = rows.indexOf(lane)
  if (index < 0) throw Error('Unknown output group')
  assign(p, members(p, lane), null)
  rows.splice(index, 1)
  if (!rows.length) p.bus.shift()
}

export const groups = {
  mixer,
  lanes,
  destination,
  members,
  canAdd,
  assign,
  add,
  setMembers,
  remove
}
