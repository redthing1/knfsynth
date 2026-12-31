import { math } from '../../host/wasm/module.js'
import { limits, strikeMaps } from '../../knf/patch/catalog.js'
import { midi } from '../fabric/parameter.js'
import { basePitch, notes } from './notes.js'
import { clamp } from './patch.js'
import { bodySettings, strikeName } from './resonator.js'
import { fitOctaves, noteRun } from './scales.js'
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
  const pitch = (v) => pitches[at(v)] - pitches[0]
  const name = (v) => barName(pitches[at(v)])

  function runs(count, phrases) {
    // Compare at the precision of a borrowed phrase. Preserve the row's
    // actual tuning and move only the hand, never the glass.
    const cents = (n) => Math.round(n * 100)
    const bars = new Map(stops.map((v) => [cents(pitch(v)), v]))
    const keys = [...bars.keys()].sort((a, b) => a - b)
    const rows = []
    function add(label, steps) {
      if (!steps || steps.every((n) => n === steps[0])) return
      if (rows.some((r) => String(r.keys) === String(steps))) return
      const positions = steps.map((n) => bars.get(n))
      rows.push({ name: label, keys: steps, positions, steps: positions.map(name) })
    }
    for (const { name, pitches } of phrases) {
      const playable = fitOctaves(pitches, count, (note) =>
        keys.map((n) => (n - cents(note)) / 1200).filter(Number.isInteger)
      )
      add(name, playable?.map(cents))
    }
    add('Low to high', noteRun(keys, count))
    add('High to low', noteRun(keys.reverse(), count))
    return rows
  }

  return {
    stops,
    parse,
    pitch,
    name,
    runs,
    snap: (v) => centre(at(v))
  }
}
