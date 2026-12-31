import { math } from '../../host/wasm/module.js'
import { preview } from './preview.js'
import { strikeTiming } from './strike_timing.js'
import { contact } from './contact.js'
import { anchor, placeGroup, positions } from './contact_surface.js'
import { copy, lookup, read, write } from './patch.js'

// Listen after the player has counted the crossings in their actual order.
function contactTrial(s, m, before, indices, apply) {
  const owner = s.owners.get(m.id)
  const trial = preview(s, owner, apply, { before })
  if (before && indices) {
    trial.band = 'contact'
    trial.index = indices
  }
  hearToEnd(s, trial, m)
  return trial
}

export function hearToEnd(s, trial, m) {
  const owner = s.owners.get(m.id)
  // Measure the audition patch: a solo strike can start earlier than its row.
  const hand = lookup(trial.patch, m.id)
  const value = (k) => read(trial.patch, hand, k, s.scopeFor(m))
  if (!value('clock')) {
    const rows = value('contacts')
    const last = (trial.index || [...rows.keys()]).reduce((ms, i) => Math.max(ms, rows[i].at), 0)
    const model = { spacing: value('spacing'), stretch: value('stretch') }
    const { at } = math.contact(model, { at: last }, 60, s.val(owner.amp, 'duration'))
    const end = s.val(owner.amp, 'wait') + at
    if (end > 500) trial.listenMs = end + 500
  }
}

// A direct tap sounds even at rest. Ridges start together, timed taps
// keep their gaps. Row identities survive for the grain lights and noise.
export function directStrike(rows, indices, rake) {
  const { contacts } = contact.atStrike(rows, indices)
  const drawing = rows.map((row) => ({ ...row, level: 0 }))
  indices.forEach((row, i) => {
    if (rake) contacts[i].at = 0
    drawing[row] = contacts[i]
  })
  return { hand: { contacts: drawing, clock: 0 }, player: { first: 1, every: 1, hitMask: 1 } }
}

// A stationary hand produces no crossing. Sound only the inspected player,
// so a second material on the return stroke stays out of the comparison.
export function projectStrike(inputs, hand, player, drawing) {
  Object.assign(hand, drawing.hand)
  if (!drawing.player) return
  hand.seek = 0
  if (player) Object.assign(player, drawing.player)
  for (const node of inputs)
    if (node !== player && node.triggerFrom === hand.id) node.triggerFrom = undefined
}

export function strikeContacts(s, m, receiver, indices, playing = false) {
  const alone = receiver !== m || (s.monitor === m.id && s.band === 'contact')
  const rake = s.val(m, 'clock')
  // Keep the original hand for timed playback. At rest, a stationary rake
  // or an isolated sample needs a direct strike to make any sound.
  const direct = !playing && (alone || rake)
  function strike(p, part) {
    if (!direct) return
    const hit = directStrike(s.val(m, 'contacts'), indices, rake)
    const hand = lookup(p, m.id)
    const player = lookup(p, receiver.id)
    const scopes = part.pad && !s.local ? [part.pad + 'A', part.pad + 'B'] : [s.local]
    for (const scope of scopes) {
      for (const [key, value] of Object.entries(hit.hand)) write(p, hand, key, value, scope)
      if (player !== hand)
        for (const [key, value] of Object.entries(hit.player)) write(p, player, key, value, scope)
    }
  }
  const trial = contactTrial(s, m, receiver, direct ? null : indices, strike)
  if (!alone) {
    if (direct) trial.monitor = undefined
    else trial.band = 'strike'
    trial.solo = trial.pad?.id
  }
  // Contact pitch is defined at middle C. A Drum pad owns its own key.
  if (!trial.pad) trial.key = 60
  return trial
}

export function contactEdit(s, m, title, drawing, selection) {
  const scope = s.scopeFor(m)
  function apply(p) {
    // a first edit on a local stroke must not share mutable contact rows.
    write(p, lookup(p, m.id), 'contacts', copy(drawing), scope)
  }
  return {
    drawing,
    selection,
    hear() {
      const tap = s.byId.get(s.monitor)
      const before = tap === m || tap?.triggerFrom === m.id ? tap : undefined
      return contactTrial(s, m, before, s.band === 'contact' && selection, apply)
    },
    commit: (select) => s.edit(title, apply, { select })
  }
}

export function contactTiming(s, m, indices) {
  const drawing = s.val(m, 'contacts')
  const selection = indices.length === 1 ? [...drawing.keys()] : indices
  const rake = s.val(m, 'clock')
  const at = rake ? positions(drawing) : drawing.map((p) => p.at)
  const row = strikeTiming(selection.map((i) => ({ at: at[i], level: drawing[i].level })))
  if (!row) return
  function edit(changes) {
    const next = [...drawing]
    for (const i of selection)
      if (changes.has(at[i]))
        next[i] = { ...drawing[i], [rake ? 'place' : 'at']: changes.get(at[i]) }
    return contactEdit(s, m, rake ? 'Space ridges' : 'Time contacts', next, selection)
  }
  return { ...row, edit }
}

export function copyContacts(points, indices, rake = false) {
  const x = rake && positions(points)
  return indices.map((i) => (x ? { ...points[i], place: x[i] } : { ...points[i] }))
}

export function pasteContacts(s, m, rows, at) {
  // append to leave every receiving lane at its original index.
  const drawing = [...s.val(m, 'contacts')]
  const selection = rows.map((_, i) => drawing.length + i)
  const plan = contactEdit(s, m, 'Paste contacts', drawing, selection)
  if (s.val(m, 'clock')) {
    // Freeze positions on a private copy. Auditioning cannot change the original.
    for (const i of drawing.keys()) drawing[i] = { ...drawing[i] }
    anchor(drawing)
    contact.insert(drawing, drawing.length - 1, rows)
    return { ...plan, ...placeGroup(drawing.slice(selection[0]), at) }
  }
  const start = Math.min(...rows.map((p) => p.at))
  const shift = contact.insert(drawing, drawing.length - 1, rows, (at ?? start) - start)
  return { ...plan, start: start + shift, shift }
}
