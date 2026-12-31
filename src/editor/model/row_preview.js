import {
  defs,
  lfoRates,
  limits,
  readsBeat,
  readsHits,
  repeatRates,
  routeModes,
  stepCells
} from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { publish } from './automation.js'
import { pin } from './choices.js'
import { addMod, route } from './compose.js'
import { hearToEnd } from './contact_edit.js'
import { incoming, lookup } from './patch.js'
import { repeat } from './repeat.js'

// Repeat can visit a whole row on one key. Leave two rests for the last
// release. All assignments and step locks live on the audition patch.
export function playRow(trial, bpm, values) {
  const { patch, parts } = trial
  if (
    !parts.length ||
    patch.mods.length + 2 > limits.modulators ||
    patch.links.length >= limits.routes
  )
    return
  const times = Object.values(repeatRates).map((beats) => (60000 * beats) / bpm)
  const period = times.reduce((a, b) => (Math.abs(b - 170) < Math.abs(a - 170) ? b : a))
  const walk = addMod(patch, 'repeat', 'Row', {
    division: times.indexOf(period),
    length: values.length + 2
  })
  for (const part of parts) repeat.assign(part, walk)
  const step = addMod(patch, 'macro', 'Strike', { value: 0 })
  publish(patch, step, 0)
  for (const [i, hit] of walk.grid.entries()) {
    if (i < values.length) repeat.hold(hit, step.id, values[i])
    else hit.action = 'rest'
  }
  trial.listenMs = period * values.length
  return step
}

export function hearSteps(s, trial, id, bpm) {
  const { patch } = trial
  const item = lookup(patch, id)
  const m = item.kind === 'route' ? lookup(patch, item.from) : item
  const keys = stepCells.slice(0, m.slots)
  if (readsBeat(m)) {
    const period = (Object.values(lfoRates)[m.division] * 60000) / bpm
    const end = math.clockTime(m, { step: m.slots, offset: 0 }, bpm) / math.stepTime(bpm)
    trial.listenMs = Math.min(4000, period * end)
  } else if (readsHits(m)) {
    // A hand already plays the row in its own rhythm and direction.
    const hand = s.byId.get(m.triggerFrom)
    if (hand?.kind === 'contact') hearToEnd(s, trial, hand)
  } else if (m.kind === 'variation') {
    // Auditions deliberately leave the player's turn alone. Play the
    // signed values themselves, preserving Via and both stroke ranges.
    if (patch.mods.length + 3 > limits.modulators) return trial
    const step = playRow(
      trial,
      bpm,
      keys.map((k) => (m[k] + 100) / 200)
    )
    if (!step) return trial
    const signed = addMod(patch, 'combine', 'Offsets', { on: m.on })
    route(patch, step, signed, 'left', 100, '', { scale: routeModes.convert })
    for (const link of patch.links) {
      if (link.from === m.id) link.from = signed.id
      if (link.via === m.id) link.via = signed.id
    }
  } else {
    const step = playRow(
      trial,
      bpm,
      keys.map((_, i) => (i + 0.5) / m.slots)
    )
    if (!step) return trial
    m.clock = defs.steps.clock.initial
    m.level = 0
    for (const link of incoming(patch, m.id, 'level')) pin(patch, link, 'on', 0)
    route(patch, step, m, 'level', 100)
  }
  return trial
}
