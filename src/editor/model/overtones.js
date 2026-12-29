import { math } from '../../host/wasm/module.js'
import { defs, limits } from '../../knf/patch/catalog.js'
import { simplify } from './analysis.js'
import { pitchedCycles } from './extract.js'
import { clamp } from './patch.js'

const tolerance = 0.025
const silence = 0.002

// each wave was levelled to help the alignment. undo that change so a
// bright attack can fade into the same note with a much quieter tail.
function spectrum(frame, gain) {
  const bins = math.cycleSpectrum(frame.samples)
  const limit = Math.min(limits.partials, Math.floor(frame.length / 2), bins.length / 2 - 1)
  const scale = (2 * gain) / frame.gain
  const pairs = new Float64Array(2 * limits.partials)
  for (let i = 0; i < 2 * limit; i++) pairs[i] = bins[i + 2] * scale
  return { at: frame.at, pairs }
}

// stop when the whole discarded tail is quieter than the fitting error.
function extent({ pairs }) {
  let power = 0
  for (let i = pairs.length; i > 0; i -= 2) {
    power += pairs[i - 2] ** 2 + pairs[i - 1] ** 2
    if (power > tolerance ** 2) return i / 2
  }
  return 0
}

// a stable dying harmonic needs only a level and a ring time. estimate
// the loss on the clear part, then check the full complex path so a
// changing phase or a second attack stays in the drawing.
function ring(path, i, time) {
  const k = 2 * i
  const x = path[0].pairs[k],
    y = path[0].pairs[k + 1]
  const peak = x * x + y * y
  if (!time || peak < 0.01 ** 2) return 0

  let loss = 0,
    weight = 0,
    count = 0
  for (const { at, pairs } of path) {
    const power = (pairs[k] ** 2 + pairs[k + 1] ** 2) / peak
    if (power < 0.01) continue
    count++
    loss -= (at * power * Math.log(power)) / 2
    weight += at * at * power
  }
  if (count < 3 || loss <= 0) return 0
  const duration = Math.round((Math.log(1000) * time * weight) / loss)
  if (duration < 1 || duration > limits.partialRing) return 0
  for (const { at, pairs } of path) {
    const gain = math.retention(at * time, duration)
    const delta = (x * gain - pairs[k]) ** 2 + (y * gain - pairs[k + 1]) ** 2
    if (delta > 0.005 ** 2 + peak * 0.035 ** 2) return 0
  }
  return duration
}

function point({ at, pairs }, count) {
  const levels = [],
    phases = []
  for (let i = 0; i < count * 2; i += 2) {
    const x = pairs[i],
      y = pairs[i + 1]
    const level = Math.hypot(x, y)
    levels.push(level > silence ? +level.toFixed(5) : 0)
    phases.push(level > silence ? +(Math.atan2(y, x) / (2 * Math.PI)).toFixed(5) : -0.25)
  }
  return { at, levels, phases }
}

// leave a body under the bright group even if the first audible
// harmonic is far above the fundamental. a short peak matters too.
function upperTones(points) {
  const power = points[0].levels.map((_, i) => Math.max(...points.map((p) => p.levels[i])) ** 2)
  const total = power.reduce((sum, x) => sum + x, 0)
  let split = power.length
  let lower = 0,
    best = total
  for (let i = 0; i < power.length - 1; i++) {
    lower += power[i]
    const difference = Math.abs(total - 2 * lower)
    if (difference < best) {
      split = i + 1
      best = difference
    }
  }
  return power.map((_, i) => +(i >= split))
}

function drawing(frames, time) {
  const gain = Math.min(...frames.map((f) => f.gain))
  const path = frames.map((f) => spectrum(f, gain))

  const count = Math.max(...path.map(extent))
  if (!count) throw Error('No clear harmonics')
  const rings = Array.from({ length: count }, (_, i) => ring(path, i, time))
  for (const { pairs } of path) {
    for (let i = 0; i < count; i++) {
      if (!rings[i]) continue
      pairs[i * 2] = path[0].pairs[i * 2]
      pairs[i * 2 + 1] = path[0].pairs[i * 2 + 1]
    }
    pairs.fill(0, count * 2)
  }

  // fit complex amplitudes as the instrument interpolates them. crossing
  // 180 degrees should not need a row of artificial points.
  const error = tolerance / Math.sqrt(2 * limits.partials)
  const points = simplify(path, 'pairs', { limit: 8, error, single: true }).map((f) =>
    point(f, count)
  )
  const offsets = Array(count).fill(0)
  const partials = { points, offsets, group: upperTones(points) }
  if (rings.some(Boolean)) partials.rings = rings
  return partials
}

export function extractBank(take) {
  const { frames, time, hz } = pitchedCycles(take)
  const partials = drawing(frames, time)
  const root = take.root ?? defs.bank.root.initial
  const distance = 12 * Math.log2(hz / math.hz(root))
  const { pitch, cents } = defs.bank
  const whole = clamp(Math.round(distance), pitch.min, pitch.max)
  const fine = clamp(Math.round(100 * (distance - whole)), cents.min, cents.max)
  const travel =
    partials.points.length > 1 ? { time: clamp(time, defs.bank.time.min, defs.bank.time.max) } : {}
  return { partials, pitch: whole, cents: fine, ...travel }
}
