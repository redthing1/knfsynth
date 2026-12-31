import { defs, delayTaps } from '../../knf/patch/catalog.js'
import { strikeTiming } from './strike_timing.js'
import { hasLevel } from './assignment.js'
import { noteSets, stepRun } from './scales.js'

// Bring a leap outside the shifter's range back by whole octaves.
export function tapInterval(st) {
  const limit = defs.echo[delayTaps[0].tune].max
  const octaves = Math.max(0, Math.ceil((Math.abs(st) - limit) / 12))
  return st - 12 * Math.sign(st) * octaves
}

// A free tap can cross its neighbours. Assign pitches in time order,
// including level modulation, without touching silent taps or their wiring.
export function soundingTaps(s, m) {
  return delayTaps
    .filter((p) => hasLevel(s, m, p.level))
    .map(({ at, level, tune }) => ({
      at: at ? s.val(m, at) : 100,
      key: tune,
      time: at,
      level: s.val(m, level)
    }))
    .sort((a, b) => a.at - b.at)
}

// The dry hit and the end of the delay line are the boundaries of one trip.
export function tapTiming(taps) {
  const row = strikeTiming([{ at: 0, level: 100 }, ...taps, { at: 100, level: 0 }])
  if (!row) return
  function values(changes) {
    const result = {}
    for (const { at, time } of taps) if (time && changes.has(at)) result[time] = changes.get(at)
    return result
  }
  return { ...row, values }
}

export function tapTunes(taps, sources, scales = noteSets()) {
  if (taps.length < 2) return []
  const rows = []
  const seen = new Set()
  function add(name, pitches) {
    const steps = taps.map((_, i) => tapInterval(pitches[i % pitches.length]))
    const tag = steps.join()
    if (seen.has(tag)) return
    seen.add(tag)
    const values = Object.fromEntries(taps.map((p, i) => [p.key, steps[i]]))
    rows.push({ name, values, steps })
  }
  for (const { name, pitches } of sources) add(name, pitches)
  add('Unison', [0])
  for (const [name, set] of scales) {
    const pitches = stepRun(set, taps.length, 0, defs.echo[taps[0].key].max)
    if (!pitches) continue
    // Dry sound on the downbeat, return to it at End.
    if (taps.at(-1).at === 100) pitches.push(pitches.shift())
    add(name, pitches)
  }
  return rows
}
