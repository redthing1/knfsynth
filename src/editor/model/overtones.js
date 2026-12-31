import { math } from '../../host/wasm/module.js'
import { defs, limits } from '../../knf/patch/catalog.js'
import { groupOf } from './tone_group.js'
import { gridOf } from '../../knf/patch/cycles.js'
import { simplify } from './analysis.js'
import { pitchedCycles } from './extract.js'
import { spectrumOf } from './harmonics.js'
import { rowPath } from './table_path.js'
import { clamp } from './patch.js'

const tolerance = 0.025
const silence = 0.002

// each wave was levelled to help the alignment. undo that change so a
// bright attack can fade into the same note with a much quieter tail.
function spectrum({ at, samples, length = samples.length, gain = 1 }, reference = 1) {
  const { bins } = spectrumOf(samples)
  const limit = Math.min(limits.partials, Math.floor(length / 2), bins.length / 2 - 1)
  const scale = (2 * reference) / gain
  const pairs = new Float64Array(2 * limits.partials)
  for (let i = 0; i < 2 * limit; i++) pairs[i] = bins[i + 2] * scale
  return { at, pairs }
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

function point({ at, pairs }, count, floor, scale) {
  const levels = [],
    phases = []
  for (let i = 0; i < count * 2; i += 2) {
    const x = pairs[i],
      y = pairs[i + 1]
    const level = Math.hypot(x, y) / scale
    levels.push(level > floor ? +level.toFixed(5) : 0)
    phases.push(level > floor ? +(Math.atan2(y, x) / (2 * Math.PI)).toFixed(5) : -0.25)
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

// fit complex amplitudes as the instrument interpolates them. crossing
// 180 degrees should not need a row of artificial points.
function fit(path, count, { limit, tolerance, floor = silence, scale = 1, range }) {
  const error = tolerance / Math.sqrt(2 * limits.partials)
  const frames = simplify(path, 'pairs', { limit, error, single: true })
  const points = frames.map((frame) => point(frame, count, floor, scale))
  const offsets = Array(count).fill(0)
  const group = range
    ? offsets.map((_, i) => +(i + 1 >= range[0] && i + 1 <= range[1]))
    : upperTones(points)
  return { points, offsets, group }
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

  const partials = fit(path, count, { limit: 8, tolerance })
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

// a known period needs no pitch detector, alignment estimate or fitted ring.
// zero phase aligns each harmonic to a sine before the static phase shift.
function cycleSpectra(frames, source, aligned) {
  const path = frames.map((frame) => spectrum(frame))
  const phase = source.phase ?? 0
  const comb = math.combCurve(source, 1, limits.partials)
  const floor = 0.00001
  let count = 0,
    peak = 0
  for (let h = 1; h <= limits.partials; h++) {
    const i = 2 * (h - 1)
    const turn = h * phase * 0.01 * 2 * Math.PI
    const re = comb[i]
    const im = comb[i + 1]
    const gain = Math.hypot(re, im)
    const c = re * Math.cos(turn) - im * Math.sin(turn)
    const s = re * Math.sin(turn) + im * Math.cos(turn)
    for (const { pairs } of path) {
      const x = pairs[i],
        y = pairs[i + 1]
      const magnitude = Math.hypot(x, y)
      peak = Math.max(peak, gain * magnitude)
      if (gain * magnitude > floor) count = h
      pairs[i] = aligned ? s * magnitude : c * x - s * y
      pairs[i + 1] = aligned ? -c * magnitude : s * x + c * y
    }
  }
  if (!count) throw Error('No clear harmonics in the first ' + limits.partials + ' partials')
  return { path, peak, count, floor }
}

function bankTuning(transpose) {
  const pitch = clamp(Math.round(transpose), defs.bank.pitch.min, defs.bank.pitch.max)
  const cents = +(100 * (transpose - pitch)).toFixed(6)
  if (cents < defs.bank.cents.min || cents > defs.bank.cents.max)
    throw Error('Transpose closer to the keyboard before converting to Partials')
  return { pitch, cents }
}

function fromCycles(frames, source, transpose, grid = {}) {
  const { pitch, cents } = bankTuning(transpose)
  const { path, peak, count, floor } = cycleSpectra(frames, source, grid.blend === 'aligned')
  // keep the selected range editable even if its top harmonic is silent.
  const last = grid.group && grid.group[0] <= limits.partials ? grid.group[1] : 0
  const size = clamp(last, count, limits.partials)

  // one shared gain preserves changes of loudness across the drawing.
  const scale = Math.max(1, peak)
  const partials = fit(path, size, {
    limit: limits.frames,
    tolerance: peak * 0.005,
    floor,
    scale,
    range: grid.group
  })
  const level = Math.min(defs.bank.level.max, (source.level ?? defs.bank.level.initial) * scale)
  return { partials, pitch, cents, level, pan: source.pan ?? 0 }
}

export function cycleBank(frame) {
  return fromCycles([{ at: 0, samples: frame.samples }], frame, frame.transpose ?? 0)
}

// the primary X scan becomes a piecewise linear drawing within the bank's
// harmonic, frame and travel limits. separate heads, warp, unison and links
// stay with the oscillator. a fixed Hz offset is exact at the reference key.
export function tableBank(m, row = 0, index, key = 60) {
  const grid = gridOf(m.cycles)
  const frames = grid.rows[row].frames
  const root = math.hz(key)
  const transpose = 12 * Math.log2(math.tuned(m, root) / root)
  if (index != null || frames.length === 1) {
    const samples = frames[index ?? 0].samples
    return fromCycles([{ at: 0, samples }], m, transpose, grid)
  }
  const { motion, path } = rowPath(m, frames, grid.blend)
  return { ...fromCycles(path, m, transpose, grid), ...motion }
}

// keep each mode on its own numbered bar. intersect the eight tuning
// ranges, then put the fundamental as close to the first ring as possible.
export function resonatorBank(m, { key = 60, partner = false, root = key } = {}) {
  const rows = math.resonances(m, key, partner)
  const levels = rows.map((row) => row.level)
  if (!levels.some((x) => x > silence)) throw Error('No clear modes at this strike')
  const rings = rows.map((row) => row.duration)
  if (rings.some((ms) => ms < 1 || ms > limits.partialRing))
    throw Error('Partials need ring times from 1 ms to ' + limits.partialRing / 1000 + ' s')

  const hz = math.hz(root)
  const shifts = rows.map(({ frequency }, i) => 12 * Math.log2(frequency / (hz * (i + 1))))
  const { pitch, cents } = defs.bank
  const low = Math.max(pitch.min + cents.min / 100, Math.max(...shifts) - 12)
  const high = Math.min(pitch.max + cents.max / 100, Math.min(...shifts) + 12)
  // at opposite octave stops the common interval can be a single pitch.
  if (low > high + 1e-9) throw Error('Rings outside the tuning range of Partials')
  const anchor = clamp(shifts[0], low, high)
  const offsets = shifts.map((x) => clamp(100 * (x - anchor), -1200, 1200))

  // the strike can move either way across a node. start on the
  // matching zero crossing and leave each height unsigned.
  const phases = rows.map(({ strike }) => (strike < 0 ? 0.25 : -0.25))
  const points = [{ at: 0, levels, phases }]
  const group = m.air || m.modes.group ? groupOf(m.modes).slice() : upperTones(points)
  const partials = { offsets, rings, points, group }
  return { partials, ...bankTuning(anchor), air: m.air, airWidth: m.airWidth }
}
