import {
  grainRead,
  hitLaunch,
  hitFields,
  hitSteps,
  limits,
  readsHits
} from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { choice } from './preview.js'
import { grainPlayers, lookup, write } from './patch.js'

export function hitRule(s, m) {
  return Object.fromEntries(hitSteps.map((k) => [k, s.val(m, k)]))
}

export function hitCount(s, hand) {
  if (hand?.kind === 'contact' && !s.val(hand, 'clock'))
    return s.val(hand, 'contacts').filter((row) => row.level).length
}

// Follow uses the drawing index, including silent marks. The same step
// can belong to several contacts when the row is shorter than the drawing.
export function followedContacts(s, row) {
  if (row.kind !== 'steps' || !row.order || !readsHits(row)) return
  const hand = s.byId.get(row.triggerFrom)
  if (hand?.kind !== 'contact') return
  const steps = Array.from({ length: row.slots }, () => [])
  s.val(hand, 'contacts').forEach((_, i) => {
    steps[math.shiftedStep(i, row.slots, row.shift)].push(i)
  })
  return { hand, steps }
}

function maskFor(rule, first, every) {
  let bits = 0
  for (let i = 0; i < every; ++i) if (math.playsHit(first + i, rule)) bits |= 1 << i
  return bits
}

// A timed drawing has an end. For a stream, show whole turns of the
// existing divider so opening the picker never cuts a cycle in half.
export function hitGrid(rule, count) {
  if (rule.hitMask !== 1)
    return { first: rule.first, every: rule.every, hitMask: rule.hitMask & allHits(rule.every) }
  const first = !count && rule.first > rule.every ? rule.first : 1
  const every = count || rule.every * Math.ceil(8 / rule.every)
  return { first, every, hitMask: maskFor(rule, first, every) }
}

export const allHits = (count) => (1 << count) - 1

// Wrap within the visible cycle, even if a longer drawing was just shortened.
export function shiftHits(mask, count, offset) {
  const n = ((offset % count) + count) % count
  const bits = mask & allHits(count)
  return ((bits << n) | (bits >> (count - n))) & allHits(count)
}

// Where one division says exactly the same thing, keep First and Every.
export function simplifyHits(rule) {
  const { first, every, hitMask } = rule
  if (!hitMask) return rule
  const start = first + 31 - Math.clz32(hitMask & -hitMask)
  if (start > limits.contacts) return rule
  for (let n = 1; n <= every; ++n) {
    if (every % n) continue
    const simple = { first: start, every: n, hitMask: 1 }
    if (start < first + n && maskFor(simple, first, every) === hitMask) return simple
  }
  return rule
}

// Alternate the hits that reach this player. An odd number reverses the
// hand on the second pass, so both passes have to fit in a single cycle.
export function alternateHits(rule, count = Infinity) {
  const { first, every } = rule
  const active = []
  for (let i = 0; i < every; ++i) if (math.playsHit(first + i, rule)) active.push(i)
  if (!active.length) return
  const repeat = active.length % 2 === 1
  let cycle = repeat ? every * 2 : every
  if (cycle > limits.contacts) {
    if (count === Infinity) return
    cycle = limits.contacts
  }
  if (repeat) active.push(...active.map((i) => i + every))
  if (first + active[1] > count) return
  const sides = [0, 0]
  active.forEach((bit, turn) => {
    if (bit < cycle) sides[turn % 2] |= 1 << bit
  })
  return sides.map((bits) => simplifyHits({ first, every: cycle, hitMask: bits }))
}

export function writeHits(s, p, m, settings) {
  const player = lookup(p, m.id)
  for (const k of hitFields)
    if (settings[k] !== undefined && s.val(m, k) !== settings[k])
      write(p, player, k, settings[k], s.scopeFor(m))
  return player
}

export function playsGrains(s, m) {
  return m?.kind === 'take' && s.val(m, 'clock') === grainRead && s.val(m, 'gate') === hitLaunch
}

// Samples share a hand. Movements also need to meet on the same route.
export function hitPartner(s, m) {
  const hand = s.byId.get(m.triggerFrom)
  if (!hand) return
  const split = playsGrains(s, m)
  let peers
  if (split) {
    peers = grainPlayers(s.owners.get(m.id), hand).filter((n) => playsGrains(s, n))
  } else if (readsHits(m)) {
    const paired = new Set()
    for (const { from, via } of s.p.links) {
      if (from === m.id) paired.add(via)
      if (via === m.id) paired.add(from)
    }
    peers = s.p.mods.filter((n) => paired.has(n.id) && n.triggerFrom === hand.id && readsHits(n))
  } else return
  const matches = peers.filter((n) => n !== m && s.val(n, 'direction') === s.val(m, 'direction'))
  if (matches.length === 1) return { player: matches[0], split }
}

export function chooseHits(s, m, picked, partner) {
  return choice(s, s.owners.get(m.id), 'Pick hits', (p) => {
    const rule = picked ? simplifyHits(picked) : hitRule(s, m)
    if (partner?.split) {
      const grid = picked || hitGrid(rule)
      const rest = allHits(grid.every) ^ grid.hitMask
      writeHits(s, p, partner.player, simplifyHits({ ...grid, hitMask: rest }))
    } else if (partner) writeHits(s, p, partner.player, rule)
    return writeHits(s, p, m, rule)
  })
}
