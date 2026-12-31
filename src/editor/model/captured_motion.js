import { math } from '../../host/wasm/module.js'
import { defs, limits } from '../../knf/patch/catalog.js'
import { period, similarity, simplify } from './analysis.js'
import { clamp } from './patch.js'

export const motionNames = [...defs.follower.type.options, 'Pitch']

function envelope({ samples, rate }, type, stride) {
  // A short release keeps the rest between taps. Use the instrument's
  // actual detector and reserve headroom until we've seen the loudest hit.
  const levels = math.followCut(samples, rate, { type, sense: 0, a: 1.5, r: 36, window: 8 }, stride)
  return { levels, peak: Math.max(...levels) }
}

function amplitude(take, type) {
  const { samples, rate } = take
  const stride = Math.max(1, Math.ceil(samples.length / 2400), Math.floor(rate * 0.001))
  const { levels, peak } = envelope(take, type, stride)
  if (peak < 1e-6) throw Error('Choose a cut with sound')
  // Bridge the zero crossings of a bass note without softening its entrance.
  const hold = Math.ceil((rate * 0.009) / stride)
  const points = [{ at: 0, level: 0 }]
  for (let i = 0; i < levels.length; ++i) {
    let value = levels[i]
    for (let j = Math.max(0, i - hold); j < i; ++j) value = Math.max(value, levels[j])
    points.push({ at: (i + 1) / levels.length, level: value / peak })
  }
  return { points }
}

// A hat can start while a much louder kick is ringing. Listen to the
// high end separately, but keep it quiet when the whole cut is dark.
function findHits(take, gap = 44) {
  const { samples, rate } = take
  const stride = Math.max(1, Math.round(rate / 1000))
  const step = (1000 * stride) / rate
  const all = envelope(take, 1, stride)
  if (all.peak < 1e-6) return []
  const high = new Float32Array(samples.length)
  const lag = Math.max(1, Math.round(rate / 48000))
  for (let i = lag; i < high.length; ++i) high[i] = (samples[i] - samples[i - lag]) * 0.5
  const top = envelope({ samples: high, rate }, 1, stride)
  const rise = new Float32Array(all.levels.length)
  const history = Math.min(Math.round(gap / step), 35)
  function add({ levels }, gain) {
    // A full bass cycle keeps the next crest out of the count. For a
    // close roll let the previous hit leave the window a little sooner.
    for (let i = 0; i < levels.length; i++) {
      let prior = 0
      for (let j = Math.max(0, i - history); j < i - 4; j++) prior = Math.max(prior, levels[j])
      rise[i] += gain * Math.max(0, levels[i] - prior)
    }
  }
  add(all, 1)
  add(top, (0.6 * all.peak) / Math.max(0.14 * all.peak, top.peak))

  const peak = Math.max(...rise)
  const hits = []
  for (let i = 0; i < rise.length; i++) {
    if (rise[i] < peak * 0.06 || rise[i] < Math.max(...rise.subarray(Math.max(0, i - 16), i + 17)))
      continue
    let start = i
    while (start && i - start < 6 && rise[start - 1] > rise[i] * 0.16) start--
    const at = start * step
    const level = Math.sqrt(rise[i] / peak)
    // A clap's loudest burst can come well after its first one.
    const last = hits.at(-1)
    if (last && at - last.at < gap) last.level = Math.max(last.level, level)
    else hits.push({ at, level })
  }
  return hits
}

export function recordedHits(take, gap) {
  const hits = findHits(take, gap)
  if (!hits.length) throw Error('Choose a cut with sound')
  return { hits, time: (1000 * take.samples.length) / take.rate }
}

// Allow a millisecond for the onset detector. Cut on exact samples so
// neighbouring hits share neither a click nor a missing frame.
export function hitCuts(take) {
  const hits = findHits(take)
  if (hits.length < 2) return []
  const size = take.samples.length
  const starts = hits.map(({ at }) => Math.max(0, Math.round(((at - 1) * take.rate) / 1000)))
  const percent = (i) => (100 * i) / (size - 1)
  return starts.map((frame, i) => ({
    start: percent(frame),
    end: percent((starts[i + 1] ?? size) - 1)
  }))
}

function median(a, b, c) {
  return clamp(b, Math.min(a, c), Math.max(a, c))
}

// Prefer the measured pitch. At a sudden jump it can be cheaper to
// follow a different harmonic for a few milliseconds. A sustained octave
// change must still be cheaper to keep than to correct indefinitely.
function track(notes, step) {
  const third = 12 * Math.log2(3)
  let prior = []
  for (const point of notes) {
    prior = [0, -12, 12, -third, third].map((shift) => {
      const value = point.note + shift
      let cost = prior.length ? Infinity : 0,
        prev
      for (const p of prior) {
        const travel = Math.min(1, Math.abs(value - p.value) / 12)
        const next = p.cost + 0.024 * travel * travel
        if (next < cost) {
          cost = next
          prev = p
        }
      }
      if (shift) cost += step
      return { value, cost, prev, shift }
    })
  }
  let best = prior.reduce((a, b) => (a.cost <= b.cost ? a : b))
  for (let i = notes.length - 1; i >= 0; --i) {
    // Leave the line between reliable measurements alone rather than
    // turning the beating of two overtones into a new pitch gesture.
    if (best.shift) notes.splice(i, 1)
    best = best.prev
  }
}

// Two complete periods give a strong reading. If none fits, look for
// a shorter, fast-changing cycle at the start of a drum or pluck.
const steady = [0.02, 0.04, 0.085]
const attack = [0.009, 0.012, 0.016, 0.021, 0.028, 0.037, 0.055]

function measure(samples, rate, at, windows, cycles) {
  const pos = Math.floor(at * samples.length)
  for (let span of windows) {
    let lag = period(samples, rate, pos, span, cycles)
    if (!lag || lag * (cycles + 0.1) > span * rate) continue
    const width = Math.max(0.006, (2.55 * lag) / rate)
    if (Math.abs(width / span - 1) > 0.15) {
      const fine = period(samples, rate, pos, width)
      if (fine && Math.abs(fine / lag - 1) < 0.12) {
        lag = fine
        span = width
      }
    }
    const half = Math.min(0.5, (span * rate) / (2 * samples.length))
    return { at: clamp(at, half, 1 - half), note: 69 + 12 * Math.log2(rate / (lag * 440)) }
  }
}

// A chord can acquire a lower common period as the overtones settle.
// For a real interval the old cycle must break somewhere in the transition.
function ambiguous(samples, rate, a, b) {
  if (Math.abs(a.value - b.value) < 10) return false
  const lag = Math.round(rate / (440 * 2 ** ((Math.min(a.value, b.value) - 69) / 12)))
  const margin = Math.ceil(0.016 * rate)
  const left = Math.max(lag, Math.floor(a.at * samples.length) - margin)
  const right = Math.min(samples.length - lag, Math.ceil(b.at * samples.length) + margin)
  if (right <= left) return false
  for (let c = left; c <= right; c += Math.ceil(lag / 6))
    if (similarity(samples.subarray(c - lag, c + lag), lag) < 0.62) return false
  return true
}

function pitch({ samples, rate }) {
  if (samples.length < rate * 0.02) throw Error('Choose a longer note')
  const count = clamp(Math.ceil(samples.length / (rate * 0.004)), 3, 320)
  const power = new Float64Array(count)
  for (let i = 0; i < samples.length; ++i)
    power[Math.floor((i * count) / samples.length)] += samples[i] * samples[i]
  const floor = Math.max(...power) * 0.0025
  const notes = []
  let remaining = power.reduce((n, p) => n + (p > floor), 0)
  const needed = Math.max(3, remaining * 0.4)
  for (let i = 0; i < count; ++i) {
    if (notes.length + remaining < needed) break
    if (power[i] <= floor) continue
    remaining--
    const at = (i + 0.5) / count

    const p = measure(samples, rate, at, steady, 2) ?? measure(samples, rate, at, attack, 1.6)
    if (p && (!notes.length || p.at > notes.at(-1).at + 1e-5)) notes.push(p)
  }
  if (notes.length < needed) throw Error('No clear pitch')
  track(notes, samples.length / (count * rate))
  if (notes.length < 3) throw Error('No clear pitch')
  // One bad period must not become the full depth of a tiny vibrato.
  const line = notes.map(({ at, note }, i) => ({
    at,
    value: median(notes[i - 1]?.note ?? note, note, notes[i + 1]?.note ?? note)
  }))
  if (line.some((p, i) => i && ambiguous(samples, rate, line[i - 1], p)))
    throw Error('No clear pitch')
  const low = Math.min(...line.map((p) => p.value))
  const high = Math.max(...line.map((p) => p.value))
  const home = high - low < 1 ? (high + low) / 2 : line.at(-1).value
  const depth = Math.max(...line.map((p) => Math.abs(p.value - home)))
  if (depth < 0.075) throw Error('Steady pitch')
  const points = line.map(({ at, value }) => ({ at, level: 0.5 + (0.5 * (value - home)) / depth }))
  points.unshift({ at: 0, level: points[0].level })
  points.push({ at: 1, level: points.at(-1).level })
  return { points, depth, home }
}

export function motionTrace(take, type) {
  const { min, max } = defs.contour.time
  const time = clamp((1000 * take.samples.length) / take.rate, min, max)
  const source = type === 'Pitch' ? pitch(take) : amplitude(take, motionNames.indexOf(type))
  return { ...source, time, name: type }
}

export function motionContour(trace, limit = limits.frames) {
  const { name, points, time, depth } = trace
  const held = simplify(points, 'level', {
    limit: clamp(limit, 2, limits.frames),
    error: depth ? Math.max(0.015, 0.012 / depth) : 0.045
  })
  return {
    name,
    time,
    mode: 0,
    line: { held, loop: 0, release: [{ at: 1, level: depth ? 0.5 : 0, bend: 24 }] }
  }
}
