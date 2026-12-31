import { hitFields, hitSteps, limits } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { choice } from './choices.js'
import { lookup, write } from './patch.js'

export function hitRule(s, m) {
  return Object.fromEntries(hitSteps.map((k) => [k, s.val(m, k)]))
}

export function hitCount(s, hand) {
  if (hand?.kind === 'contact' && !s.val(hand, 'clock'))
    return s.val(hand, 'contacts').filter((row) => row.level).length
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

export function chooseHits(s, m, picked, other) {
  return choice(s, s.owners.get(m.id), 'Pick hits', (p) => {
    if (!picked) return lookup(p, m.id)
    if (other) {
      const rest = allHits(picked.every) ^ picked.hitMask
      writeHits(s, p, other, simplifyHits({ ...picked, hitMask: rest }))
    }
    return writeHits(s, p, m, simplifyHits(picked))
  })
}
