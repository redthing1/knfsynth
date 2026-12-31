import { math } from '../../host/wasm/module.js'
import { limits, strikeMaps } from '../../knf/patch/catalog.js'
import { midi } from '../fabric/parameter.js'
import { basePitch, notes } from './notes.js'
import { clamp } from './patch.js'
import { bodySettings, strikeName } from './resonator.js'
import { columnAt } from './stroke.js'

export const barAt = (x) => columnAt(x, limits.modes)
export const barCentre = (i) => (100 * (i + 0.5)) / limits.modes
export const barName = (pitch) => midi(Math.round(pitch))

// Read the written tuning, independent of a held key or a moving mallet.
export function barPitches(s, body) {
  const model = bodySettings(s.val(body, 'modes'), (k) => s.val(body, k))
  if (strikeName(model) !== strikeMaps.bars) return
  const key = basePitch(s, s.owners.get(body.id))
  return math.resonances(model, key, model.aim === 100).map((r) => notes.pitch(r.frequency))
}

// A shallow route may stop partway into the last bar. Keep that bar
// playable without changing the depth, including on a reversed route.
export function barPositions(pitches, low, high) {
  const first = barAt(low / 100)
  const last = Math.ceil((high / 100) * limits.modes) - 1
  const centre = (i) => clamp(barCentre(i), low, high)
  const at = (v) => clamp(barAt(v / 100), first, last)
  const stops = Array.from({ length: last - first + 1 }, (_, i) => centre(first + i))
  const enter = notes.entry()
  function parse(text, current) {
    const key = enter(text)
    if (key === undefined) return
    const same = stops.filter((v) => Math.round(pitches[at(v)]) === Math.round(key))
    if (!same.length) return NaN
    return same.reduce((a, b) => (Math.abs(a - current) <= Math.abs(b - current) ? a : b))
  }
  return {
    stops,
    parse,
    pitch: (v) => pitches[at(v)] - pitches[0],
    name: (v) => barName(pitches[at(v)]),
    snap: (v) => centre(at(v))
  }
}
