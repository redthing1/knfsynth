import { math } from '../../host/wasm/module.js'
import { defs, delayTaps } from '../../knf/patch/catalog.js'
import { cycleSteps, meterOf, signature } from './meter.js'

// Keep the accent of a chord, including that note's timing.
function strikes(events) {
  const steps = new Map()
  for (const e of events) {
    const hit = steps.get(e.step)
    if (!hit || e.v > hit.v || (e.v === hit.v && e.offset < hit.offset)) steps.set(e.step, e)
  }
  return [...steps.values()].sort((a, b) => a.step - b.step)
}

// Bring a leap outside the shifter's range back by whole octaves.
function interval(note, root) {
  const limit = defs.echo[delayTaps[0].tune].max
  const st = note - root
  const octaves = Math.max(0, Math.ceil((Math.abs(st) - limit) / 12))
  return st - 12 * Math.sign(st) * octaves
}

export function tapRhythms({ seq, pads }) {
  const step = math.stepTime(seq.bpm)
  const lanes = pads.length
    ? pads.map((d) => ({ name: d.name, events: seq.events.filter((e) => e.pad === d.id) }))
    : [{ name: 'Rhythm', events: seq.events }]
  for (const lane of lanes) lane.events = strikes(lane.events)
  const bars = meterOf(seq)
  const result = []
  for (let start = 0, i = 0; start < seq.steps; i++) {
    const bar = bars[i % bars.length]
    const end = Math.min(seq.steps, start + cycleSteps([bar]))
    const phrases = []
    for (const lane of lanes) {
      const events = lane.events.filter((e) => e.step >= start && e.step < end)
      divide(lane.name, events, start, end, phrases)
    }
    if (phrases.length) result.push({ number: i + 1, meter: signature(bar), start, end, phrases })
    start = end
  }
  return result

  function divide(name, events, first, end, phrases) {
    if (!events.length) return
    const length = end - first
    const norm = Math.hypot(...events.map((e) => e.v))
    // The first written note is the reference, even when it wraps to End.
    const root = events[0].key
    const points = events.map((e) => {
      // The downbeat belongs to End. A slightly early downbeat falls
      // just before it, including swing carried across an odd-length bar.
      const time = math.clockTime(seq, e) / step - first
      const at = Math.abs(time) < 1e-8 ? 100 : 100 * ((time < 0 ? length + time : time) / length)
      const tune = pads.length || root == null ? 0 : interval(e.key, root)
      return { at, level: (100 * e.v) / norm, tune }
    })
    // Leave every strike available, even on a continuous roll.
    if (points.filter((p) => p.at < 100).length >= delayTaps.length) {
      const half = first + Math.floor(length / 2)
      const a = events.filter((e) => e.step < half)
      const b = events.filter((e) => e.step >= half)
      divide(name, a, first, half, phrases)
      divide(name, b, half, end, phrases)
      return
    }
    phrases.push({ name, first, end, points: points.sort((a, b) => a.at - b.at) })
  }
}

// Preserve pan, wiring and the positions of unused taps.
export function rhythmLevels({ points }, melody = false) {
  const values = Object.fromEntries(delayTaps.map(({ level }) => [level, 0]))
  for (const [i, p] of points.entries()) {
    const tap = p.at === 100 ? delayTaps.at(-1) : delayTaps[i]
    if (tap.at) values[tap.at] = p.at
    values[tap.level] = p.level
    values[tap.tune] = melody ? p.tune : 0
  }
  return values
}
