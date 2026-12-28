import { math } from '../../host/wasm/module.js'
import { limits } from '../../knf/patch/catalog.js'
import { framesAt, nearestFrame } from '../../knf/patch/frames.js'
import { clamp } from './patch.js'

const length = limits.cycleSamples
const gap = 0.001

const shapes = {
  Sine: (t) => Math.sin(2 * Math.PI * t),
  Triangle: (t) => 1 - 4 * Math.abs(((t + 0.25) % 1) - 0.5),
  Saw: (t) => (t ? 1 - 2 * t : 0),
  Square: (t) => (t === 0 || t === 0.5 ? 0 : t < 0.5 ? 1 : -1)
}

const level = (value) => +clamp(value, -1, 1).toFixed(6)
const cycle = (name) => Array.from({ length }, (_, i) => level(shapes[name](i / length)))
const spaced = (waves) =>
  waves.map((samples, i) => ({ at: i / Math.max(1, waves.length - 1), samples }))
const initialCycles = () => spaced(Object.keys(shapes).map(cycle))

function blend(frames, at) {
  const [a, b, t] = framesAt(frames, at)
  return a.samples.map((v, i) => v + (b.samples[i] - v) * t)
}

// if the cursor already lands on a frame, split the following interval.
// at the right edge prefer the gap just before it.
function insertAt(frames, cursor) {
  if (frames.length >= limits.frames) return -1
  const i = nearestFrame(frames, cursor)
  const here = frames[i].at
  if (Math.abs(here - cursor) >= gap) return cursor
  const next = frames[i + 1]?.at ?? 1
  const prior = frames[i - 1]?.at ?? 0
  if (next - here >= 2 * gap) return (here + next) / 2
  if (here - prior >= 2 * gap) return (prior + here) / 2
  return -1
}

function addFrame(frames, at, samples = blend(frames, at)) {
  if (at < 0 || at > 1 || frames.length >= limits.frames || frames.some((p) => p.at === at))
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

function line(samples, a, b) {
  const start = Math.min(a.index, b.index)
  const end = Math.max(a.index, b.index)
  for (let i = start; i <= end; i++) {
    const t = start === end ? 1 : (i - a.index) / (b.index - a.index)
    samples[i % length] = level(a.value + t * (b.value - a.value))
  }
}

// include both boundaries as in sample playback. never reverse the original.
export function readPeriod(samples, start = 0, end = 100) {
  const point = (percent) => Math.round(((samples.length - 1) * percent) / 100)
  const a = point(start)
  const b = point(end)
  const cut = samples.subarray(Math.min(a, b), Math.max(a, b) + 1)
  const wave = math.period(a <= b ? cut : cut.slice().reverse())
  const peak = Math.max(1, ...wave.map(Math.abs))
  if (!Number.isFinite(peak)) throw Error('Invalid audio samples')
  return Array.from(wave, (x) => level(x / peak))
}

function normalize(samples) {
  const mean = samples.reduce((x, y) => x + y, 0) / length
  const peak = samples.reduce((x, y) => Math.max(x, Math.abs(y - mean)), 0)
  return samples.map((v) => (peak < 1e-7 ? 0 : level((v - mean) / peak)))
}

function smooth(samples) {
  const value = (i) => samples[(i + length) % length]
  return samples.map((v, i) => level((value(i - 1) + 2 * v + value(i + 1)) * 0.25))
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
