import { limits, repeatRates } from '../../knf/patch/catalog.js'
import { publish } from './automation.js'
import { addMod, route } from './compose.js'
import { repeat } from './repeat.js'
import { listenFixed, pin } from './choices.js'
import { directStrike } from './contact_edit.js'
import { positions } from './contact_surface.js'
import { lookup } from './patch.js'

export const barCentre = (i) => (100 * (i + 0.5)) / limits.modes

// Use the instrument's own excitation. A rake at rest needs one crossing,
// so tap the nearest audible ridge in the preview only.
export function strikeBar(s, body, index) {
  // Strike uses the whole mallet. A key on the tuning ruler picks one bar.
  const settings =
    index == null
      ? { position: s.val(body, 'position') }
      : { position: barCentre(index), mallet: 0 }
  const result = listenFixed(s, body, settings)
  const part = s.owners.get(body.id)
  for (const m of part?.sources ?? []) {
    if (m.kind !== 'contact' || !s.val(m, 'clock')) continue
    const rows = s.val(m, 'contacts')
    const points = positions(rows)
    let nearest,
      distance = Infinity
    for (const [i, x] of points.entries()) {
      const d = Math.abs(x - settings.position)
      if (rows[i].level && d < distance) {
        nearest = i
        distance = d
      }
    }
    if (nearest == null) continue
    const { hand } = directStrike(rows, [nearest], true)
    const target = lookup(result.patch, m.id)
    for (const [k, v] of Object.entries(hand)) pin(result.patch, target, k, v)
  }
  return result
}

// In a stopped patch the first bar may be the only one you would hear.
// Let Repeat walk the row, using a lock per hit on a private copy.
export function strikeRow(s, body, modes, bpm) {
  if (
    !s.owners.has(body.id) ||
    s.p.mods.length + 2 > limits.modulators ||
    s.p.links.length >= limits.routes
  )
    return
  const trial = strikeBar(s, body, 0)
  const { patch } = trial
  const target = lookup(patch, body.id)
  pin(patch, target, 'modes', modes)

  const times = Object.values(repeatRates).map((beats) => (60000 * beats) / bpm)
  const period = times.reduce((a, b) => (Math.abs(b - 170) < Math.abs(a - 170) ? b : a))
  const walk = addMod(patch, 'repeat', 'Bars', {
    division: times.indexOf(period),
    length: limits.modes + 2
  })
  repeat.assign(trial.parts[0], walk)
  const step = addMod(patch, 'macro', 'Strike', { value: 0 })
  publish(patch, step, 0)
  route(patch, step, target, 'position', 100)
  for (const [i, hit] of walk.grid.entries()) {
    if (i < limits.modes) repeat.hold(hit, step.id, (barCentre(i) - barCentre(0)) / 100)
    else hit.action = 'rest'
  }
  trial.listenMs = period * limits.modes
  return trial
}
