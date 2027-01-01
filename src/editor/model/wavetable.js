import { gridOf, frameCount } from '../../knf/patch/cycles.js'
import { math } from '../../host/wasm/module.js'
import { limits } from '../../knf/patch/catalog.js'
import { framesAt, nearestFrame } from '../../knf/patch/frames.js'
import { clamp } from './patch.js'

const gap = 0.001

const shapes = {
  Sine: (t) => Math.sin(2 * Math.PI * t),
  Triangle: (t) => 1 - 4 * Math.abs(((t + 0.25) % 1) - 0.5),
  Saw: (t) => (t ? 1 - 2 * t : 0),
  Square: (t) => (t === 0 || t === 0.5 ? 0 : t < 0.5 ? 1 : -1)
}

const level = (value) => +clamp(value, -1, 1).toFixed(6)
const cycle = (name, length = limits.cycleSamples) =>
  Array.from({ length }, (_, i) => level(shapes[name](i / length)))
const spaced = (waves) =>
  waves.map((samples, i) => ({ at: i / Math.max(1, waves.length - 1), samples }))
const initialCycles = () => gridOf(spaced(Object.keys(shapes).map((name) => cycle(name))))

export function cycleScale(samples, fit = false) {
  let peak = 0
  for (const v of samples) peak = Math.max(peak, Math.abs(v))
  if (fit && peak > 0 && peak <= 0.5) return Math.max(1 / 64, 2 ** Math.ceil(Math.log2(peak)))
  return Math.max(1, peak)
}

// a phase-aligned crest can be taller than either source. preserve it
// while drawing the rest of the period and only limit total energy.
export function limitEnergy(samples) {
  let energy = 0
  for (const v of samples) energy += v * v
  if (energy <= samples.length) return
  const scale = Math.sqrt(samples.length / energy)
  for (let i = 0; i < samples.length; i++) samples[i] *= scale
}

export function offsetOf(rows, row) {
  let start = 0
  for (let j = 0; j < row; j++) start += rows[j].frames.length
  return start
}

export function frameAt(grid, index, x, y) {
  const { rows } = grid
  if (index == null) {
    const row = nearestFrame(rows, y)
    const i = nearestFrame(rows[row].frames, x)
    return { row, i, index: offsetOf(rows, row) + i }
  }
  let row = 0
  let i = index
  while (row < rows.length - 1 && i >= rows[row].frames.length) {
    i -= rows[row].frames.length
    row++
  }
  const end = rows[row].frames.length - 1
  return { row, i: Math.min(i, end), index: index - Math.max(0, i - end) }
}

export function rowSpace(grid, row) {
  const { rows } = grid
  if (frameCount(grid) + rows[row].frames.length > limits.tableFrames) return -1
  if (rows.length === 1) return rows[0].at <= 0.5 ? 1 : 0
  return insertAt(rows, rows[row].at)
}

export function duplicateRow(grid, row) {
  const at = rowSpace(grid, row)
  if (at < 0) throw Error('No room for another row')
  const frames = grid.rows[row].frames.map(({ at, samples }) => ({ at, samples: samples.slice() }))
  const next = { at, frames }
  grid.rows.push(next)
  grid.rows.sort((a, b) => a.at - b.at)
  return grid.rows.indexOf(next)
}

function blend(frames, at, mode = 'linear') {
  const [a, b, t] = framesAt(frames, at)
  if (!t || t === 1) return (t ? b : a).samples.slice()
  return math.blendCycle(a, b, t, mode)
}

// The fraction belongs to a pair, even if its endpoints are moved or
// the sounding position is crossing another row.
export function transition(frames, selected, fraction = 0.5) {
  if (frames.length < 2) return
  const left = Math.min(selected, frames.length - 2)
  const from = frames[left]
  const to = frames[left + 1]
  const t = clamp(fraction)
  const at = t === 1 ? to.at : from.at + t * (to.at - from.at)
  const fits = at >= from.at + gap && at <= to.at - gap
  return { left, from, to, t, at, fits }
}

// if the cursor already lands on a frame, split the following interval.
// at the right edge prefer the gap just before it.
function insertAt(frames, cursor) {
  if (frames.length >= limits.tableFrames) return -1
  const i = nearestFrame(frames, cursor)
  const here = frames[i].at
  if (Math.abs(here - cursor) >= gap) return cursor
  const next = frames[i + 1]?.at ?? 1
  const prior = frames[i - 1]?.at ?? 0
  if (next - here >= 2 * gap) return (here + next) / 2
  if (here - prior >= 2 * gap) return (prior + here) / 2
  return -1
}

// The oscillator follows each row's blend along X and crossfades the two
// results along Y. Rows can have different numbers and positions of frames.
export function waveAt({ rows, blend: mode }, x, y) {
  const [a, b, t] = framesAt(rows, y)
  const scan = (row) => blend(row.frames, x, mode)
  if (t === 0 || t === 1) return scan(t ? b : a)
  const from = { at: 0, samples: scan(a) }
  const to = { at: 1, samples: scan(b) }
  return math.blendCycle(from, to, t, 'linear')
}

function addFrame(frames, at, samples = blend(frames, at)) {
  if (at < 0 || at > 1 || frames.length >= limits.tableFrames || frames.some((p) => p.at === at))
    throw Error('No room for a frame')
  const frame = { at, samples: samples.slice() }
  frames.push(frame)
  frames.sort((a, b) => a.at - b.at)
  return frames.indexOf(frame)
}

function moveFrame(frames, index, at) {
  const lower = index ? frames[index - 1].at + gap : 0
  const upper = index + 1 < frames.length ? frames[index + 1].at - gap : 1
  if (lower <= upper) frames[index].at = clamp(at, lower, upper)
}

function line(samples, a, b, scale = 1) {
  const start = Math.min(a.index, b.index)
  const end = Math.max(a.index, b.index)
  for (let i = start; i <= end; i++) {
    const t = start === end ? 1 : (i - a.index) / (b.index - a.index)
    samples[i % samples.length] = scale * level(a.value + t * (b.value - a.value))
  }
  if (scale > 1) limitEnergy(samples)
}

// include both boundaries as in sample playback. never reverse the original.
export function sampleCut(samples, start, end) {
  const point = (percent) => Math.round(((samples.length - 1) * percent) / 100)
  const a = point(start)
  const b = point(end)
  const cut = samples.subarray(Math.min(a, b), Math.max(a, b) + 1)
  return a <= b ? cut : cut.slice().reverse()
}

export function readPeriod(samples, start = 0, end = 100, size = limits.cycleSamples) {
  const wave = math.period(sampleCut(samples, start, end), size)
  const peak = Math.max(1, ...wave.map(Math.abs))
  if (!Number.isFinite(peak)) throw Error('Invalid audio samples')
  return Array.from(wave, (x) => level(x / peak))
}

export function fitCycle(samples, size) {
  if (samples.length === size) return samples.slice()
  const result = Array.from(math.period(samples, size))
  limitEnergy(result)
  return result
}

function normalize(samples) {
  const mean = samples.reduce((x, y) => x + y, 0) / samples.length
  const peak = samples.reduce((x, y) => Math.max(x, Math.abs(y - mean)), 0)
  return samples.map((v) => (peak < 1e-7 ? 0 : level((v - mean) / peak)))
}

// Exchange equal amounts between pairs at successively wider spacings.
// Each pass preserves the mean and cannot add energy. Tapering both ends
// keeps the join intact without rescaling any samples outside the stroke.
export function smoothRange(samples, a, b, radius) {
  const first = Math.min(a, b)
  const end = Math.max(a, b)
  let out = samples.slice()
  for (let step = 1; step < radius * 2 && step < end - first; step *= 2) {
    const before = out
    out = before.slice()
    const strength = 0.25 * clamp((radius * 2) / step - 1)
    for (let i = first + 1; i + step < end; ++i) {
      const j = i + step
      const weight = Math.min(1, (i - first) / step, (end - j) / step)
      const transfer = (before[j] - before[i]) * strength * weight
      out[i] += transfer
      out[j] -= transfer
    }
  }
  return out
}

function smooth(samples) {
  const { length } = samples
  const value = (i) => samples[(i + length) % length]
  return samples.map((v, i) => (value(i - 1) + 2 * v + value(i + 1)) * 0.25)
}

export {
  shapes,
  cycle,
  spaced,
  initialCycles,
  blend,
  insertAt,
  addFrame,
  moveFrame,
  line,
  normalize,
  smooth
}
