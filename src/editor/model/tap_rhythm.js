import { math } from '../../host/wasm/module.js'
import { defs, delayTaps } from '../../knf/patch/catalog.js'
import { cycleSteps, meterOf, signature } from './meter.js'
import { writtenPitch } from './scales.js'

function balance(points) {
  const norm = Math.hypot(...points.map((p) => p.level))
  for (const p of points) p.level = 100 * (p.level / norm)
  return points.sort((a, b) => a.at - b.at)
}

// Keep a genuine rest at the start. Only a strike right on the cut
// belongs to End. Spend the movable taps on the clearest accents.
export function recordedTaps({ hits, time }) {
  const points = hits.map(({ at, level }) => ({ at: (100 * at) / time, level }))
  const end = hits[0].at < 5 ? points.shift() : null
  // A cut through an attack can show up at both ends of a loop.
  if (end && points.length && time - hits.at(-1).at < 12)
    end.level = Math.max(end.level, points.pop().level)
  points.sort((a, b) => b.level - a.level)
  points.splice(delayTaps.length - 1)
  if (end) points.push({ at: 100, level: end.level })
  return rhythmLevels({ points: balance(points) })
}

// Take the spacing and stereo accents, leaving the new delay's clock free.
// A centred source can reach two walls in the same sample. They add before
// converting back to the delay's equal-power pan law.
export function roomRhythm(room, rate) {
  const { early, lastReflection } = math.room(room, rate)
  const sums = new Map()
  for (const { ms, left, right } of early) {
    if (!left && !right) continue
    const ray = sums.get(ms) ?? { mid: 0, side: 0 }
    ray.mid += left + right
    ray.side += right - left
    sums.set(ms, ray)
  }
  const width = (room.width ?? defs.room.width.initial) / 100
  const points = Array.from(sums, ([ms, { mid, side }]) => ({
    at: 100 * (ms / lastReflection),
    level: Math.hypot(mid, side * width),
    pan: (400 / Math.PI) * Math.atan2(side * width, mid)
  }))
  if (points.length) return { points: balance(points) }
}

// A hit on the downbeat returns at End. Dust knows the next downbeat.
// For an isolated roll leave one average gap after the last hit instead.
export function strikeRhythms(rows, period) {
  const levels = new Map()
  for (const { at, level } of rows) {
    if (level) levels.set(at, Math.hypot(levels.get(at) ?? 0, level))
  }
  if (levels.size < 2) return []
  const hits = Array.from(levels, ([at, level]) => ({ at, level })).sort((a, b) => a.at - b.at)
  const phrases = []
  function divide(first, end) {
    const count = end - first
    const from = first ? hits[first].at : 0
    const last = hits[end - 1].at - from
    const downbeat = hits[first].at === from
    const next = hits[end]?.at ?? period
    const duration = next != null ? next - from : downbeat ? (last * count) / (count - 1) : last
    // A rake has a fixed run. Both edges can be empty, leaving just
    // the movable taps available. Keep every accent in a shorter phrase.
    const movable = count - Number(downbeat || last === duration)
    if (movable >= delayTaps.length) {
      const cut = first + Math.floor(count / 2)
      divide(first, cut)
      divide(cut, end)
      return
    }
    const points = hits.slice(first, end).map(({ at, level }) => ({
      at: at === from ? 100 : 100 * ((at - from) / duration),
      level
    }))
    phrases.push({ first, end, points: balance(points) })
  }
  divide(0, hits.length)
  return phrases
}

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
    // The first written note is the reference, even when it wraps to End.
    const root = writtenPitch(events[0])
    const points = events.map((e) => {
      // The downbeat belongs to End. A slightly early downbeat falls
      // just before it, including swing carried across an odd-length bar.
      const time = math.clockTime(seq, e) / step - first
      const at = Math.abs(time) < 1e-8 ? 100 : 100 * ((time < 0 ? length + time : time) / length)
      const tune = root == null ? 0 : interval(writtenPitch(e), root)
      return { at, level: e.v, tune }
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
    phrases.push({ name, first, end, points: balance(points) })
  }
}

// Move only the properties supplied by the source. Keep the same
// connections and leave the positions of unused taps alone.
export function rhythmLevels({ points }, melody = false) {
  const values = Object.fromEntries(delayTaps.map(({ level }) => [level, 0]))
  for (const [i, p] of points.entries()) {
    const tap = p.at === 100 ? delayTaps.at(-1) : delayTaps[i]
    if (tap.at) values[tap.at] = p.at
    values[tap.level] = p.level
    if (p.pan != null) values[tap.pan] = p.pan
    if (p.tune != null) values[tap.tune] = melody ? p.tune : 0
  }
  return values
}
