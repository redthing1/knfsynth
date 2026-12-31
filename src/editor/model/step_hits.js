import { math } from '../../host/wasm/module.js'
import { limits } from '../../knf/patch/catalog.js'

// Show a full turn of a drawn rhythm. A single regular division can
// fit several turns, making it possible to see the steps advancing.
export function pulseCount({ every, hitMask, slots }) {
  if (hitMask !== 1) return every
  const turns = Math.min(slots, Math.floor(limits.contacts / every))
  return every * turns
}

// Count earlier hits by whole turns so a long roll costs the same as a short one.
function playedBefore(rule, start) {
  const length = Math.max(0, start + 1 - rule.first)
  const turns = Math.floor(length / rule.every)
  const tail = length % rule.every
  let played = 0
  for (let i = 0; i < rule.every; ++i) {
    if (math.playsHit(rule.first + i, rule)) played += turns + Number(i < tail)
  }
  return played
}

// Equal-time contacts share one advance. Follow chooses the strongest
// mark, with the earlier drawing index breaking a tie.
function winner(contacts, first, end, rule) {
  let picked
  for (let i = first; i < end; ++i) {
    if (!math.playsHit(i + 1, rule)) continue
    const row = contacts[i]
    if (
      !picked ||
      row.level > picked.level ||
      (row.level === picked.level && row.index < picked.index)
    )
      picked = row
  }
  return picked?.index
}

export function stepHits(rule, contacts, start = 0) {
  const count = contacts ? contacts.length : pulseCount(rule)
  const hits = []
  let next = playedBefore(rule, start)
  for (let i = 0; i < count; ) {
    const number = start + i + 1
    let end = i + 1
    let index
    if (contacts) {
      while (end < count && contacts[i].at === contacts[end].at) ++end
      index = winner(contacts, i, end, rule)
    } else if (math.playsHit(number, rule)) index = number - 1

    const position = index == null ? null : rule.order ? index : next++
    const step = position == null ? null : math.shiftedStep(position, rule.slots, rule.shift)
    hits.push({ number, end: start + end, step, position })
    i = end
  }
  return hits
}
