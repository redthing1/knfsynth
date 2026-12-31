import { math } from '../../host/wasm/module.js'
import { defs, delayTaps } from '../../knf/patch/catalog.js'
import { cycleSteps, meterOf, signature } from './meter.js'
import { patternLines } from './pattern_lane.js'
import { writtenPitch } from './scales.js'
import { tapInterval } from './tap_pitch.js'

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

function strikeAccents(rows, rule) {
  const moments = new Map()
  let turn = 0
  for (const [i, { at, level, index = i }] of rows.entries()) {
    if (!level) continue
    const hit = moments.get(at) ?? { at, level: 0, strength: 0 }
    moments.set(at, hit)
    turn++
    if (rule && !math.playsHit(turn, rule)) continue
    hit.level = Math.hypot(hit.level, level)
    // Simultaneous taps add their levels. Steps follows the strongest
    // mark and breaks ties by the index in the drawing.
    const strength = Math.abs(level)
    if (strength > hit.strength || (strength === hit.strength && index < hit.index)) {
      hit.strength = strength
      hit.index = index
    }
  }
  return [...moments.values()].sort((a, b) => a.at - b.at)
}

// The first accent comes back at End. Leave an average gap after the last
// hit of a roll and keep that same clock if the player skips either end.
export function strikeRhythms(rows, period, line) {
  const all = strikeAccents(rows, line?.rule)
  const hits = all.filter((h) => h.level)
  if (hits.length < 2) return []
  if (line?.stream) {
    const count = delayTaps.length - Number(hits[0].at > 0)
    period = hits.splice(count)[0]?.at
  }
  period ??= all.at(-1).at * (all[0].at ? 1 : all.length / (all.length - 1))
  if (line) {
    for (const [i, hit] of hits.entries()) {
      const slot = (line.follow ? hit.index : i) % line.pitches.length
      hit.tune = tapInterval(line.pitches[slot])
    }
  }
  const phrases = []
  function divide(first, end) {
    const count = end - first
    const from = first ? hits[first].at : 0
    const last = hits[end - 1].at - from
    const downbeat = hits[first].at === from
    const duration = (hits[end]?.at ?? period) - from
    // A rake has a fixed run. Both edges can be empty, leaving just
    // the movable taps available. Keep every accent in a shorter phrase.
    const movable = count - Number(downbeat || last === duration)
    if (movable >= delayTaps.length) {
      const cut = first + Math.floor(count / 2)
      divide(first, cut)
      divide(cut, end)
      return
    }
    const points = hits.slice(first, end).map(({ at, level, tune }) => ({
      at: at === from ? 100 : 100 * ((at - from) / duration),
      level,
      ...(line && { tune })
    }))
    phrases.push({ first, end, points: balance(points) })
  }
  divide(0, hits.length)
  return phrases
}

export function tapRhythms(patch) {
  const { seq } = patch
  const step = math.stepTime(seq.bpm)
  const lanes = patternLines(patch)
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
      const tune = root == null ? 0 : tapInterval(writtenPitch(e) - root)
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
