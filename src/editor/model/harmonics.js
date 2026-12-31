import { math } from '../../host/wasm/module.js'
import { shapeBand } from './harmonic_shape.js'
import { clamp } from './patch.js'

const tau = 2 * Math.PI
const silence = -84
const floor = 10 ** (silence / 20)
const ceiling = 20 * Math.log10(Math.SQRT2)
const gain = (db) => (db <= silence ? 0 : Math.pow(10, db / 20))
const db = (level) => Math.max(silence, 20 * Math.log10(level))
const wrap = (degrees) => degrees - 360 * Math.floor((degrees + 180) / 360)

export const harmonicRange = (first, last) => (first === last ? String(first) : first + '–' + last)

export const amplitude = {
  name: 'Level',
  min: silence,
  max: ceiling,
  unit: 'dB',
  position: (value) => clamp((value - silence) / (ceiling - silence)),
  value: (t) => (t < 0.012 ? silence : silence + t * (ceiling - silence))
}
export const angle = {
  name: 'Phase',
  min: -180,
  max: 180,
  unit: '°',
  position: (value) => (value + 180) / 360,
  value: (t) => (t - 0.5) * 360
}

const spectra = new WeakMap()

export function spectrumOf(samples) {
  if (spectra.has(samples)) return spectra.get(samples)
  // the WASM buffer is reused by the next plot. retain just the spectrum
  // of this revision, keyed by the same sample array as edit history.
  const bins = math.cycleSpectrum(samples).slice()
  let energy = 0
  for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i]
  // calculate polar coordinates only for the bars that are read. the
  // rest of a long row can stay in the oscillator's native transform.
  const level = (h) => 2 * Math.hypot(bins[2 * h], bins[2 * h + 1])
  const phase = (h) =>
    level(h) > 1e-6 ? wrap((360 * Math.atan2(bins[2 * h], -bins[2 * h + 1])) / tau) : 0
  const wave = {
    samples,
    bins,
    level,
    phase,
    size: bins.length / 2,
    energy: energy / samples.length
  }
  if (Object.isFrozen(samples)) spectra.set(samples, wave)
  return wave
}

export const levelAt = (wave, h) => db(wave.level(h))
export const binValue = (wave, axis, h) => (axis === angle ? wave.phase(h) : levelAt(wave, h))

// an audition contains just the selected partials at their original level.
// let normal table playback handle pitch, bandwidth, warp and unison.
export function isolate(samples, first, last, aligned) {
  const { bins } = spectrumOf(samples)
  const band = new Float32Array(bins.length)
  band.set(bins.subarray(2 * first, 2 * last + 2), 2 * first)
  const cycle = Array.from(math.cycleFromSpectrum(band))
  const frames = [{ at: 0, samples: cycle }]
  return { blend: aligned ? 'aligned' : 'linear', rows: [{ at: 0, frames }] }
}

export function replaceHarmonics(wave, changes) {
  const { bins, samples } = wave
  let budget = 1 - wave.energy,
    cost = 0
  for (const [h, { level }] of changes) {
    budget += 0.5 * wave.level(h) ** 2
    cost += 0.5 * level ** 2
  }
  // reserve energy for the untouched partials first. if a brush hits the
  // RMS limit, only the affected region should stop getting louder.
  const scale = cost > budget && cost > 0 ? Math.sqrt(Math.max(0, budget) / cost) : 1
  const difference = new Float32Array(samples.length)
  let modified = false
  for (const [h, { level, phase }] of changes) {
    const size = 0.5 * level * scale
    const turn = (tau * phase) / 360
    const x = size * Math.sin(turn) - bins[2 * h]
    const y = -size * Math.cos(turn) - bins[2 * h + 1]
    if (x * x + y * y < 1e-14) continue
    difference[2 * h] = x
    difference[2 * h + 1] = y
    modified = true
  }
  if (!modified) return samples
  const delta = math.cycleFromSpectrum(difference)
  const result = Array(samples.length)
  for (let i = 0; i < result.length; i++) result[i] = samples[i] + delta[i]
  return result
}

// one stroke always works from its starting waves. crossing a bar a second
// time or moving back to zero won't compound changes made on the way.
export function brush(frames, index, radius = 0) {
  const active = spectrumOf(frames[index].samples)
  const scope = []
  for (let i = 0; i < frames.length; i++) {
    const distance = Math.abs(i - index)
    if (distance > radius) continue
    const share = 0.5 + 0.5 * Math.cos((Math.PI * distance) / (radius + 1))
    scope.push({ i, share, samples: frames[i].samples, wave: i === index ? active : null })
  }
  const strokes = new Map()
  let profile

  function draw(axis, h, value) {
    profile = null
    const original = binValue(active, axis, h)
    if (axis === angle) strokes.set(h, { turn: wrap(value - original) })
    else if (value <= silence) strokes.set(h, { ratio: 0 })
    else if (value <= original) strokes.set(h, { ratio: gain(value) / gain(original) })
    else strokes.set(h, { add: gain(value) - gain(original) })
  }

  function move(axis, lo, hi, amount) {
    if (axis.shape) {
      profile = (wave, share) => shapeBand(wave, lo, hi, floor, axis, amount * share)
      return
    }
    profile = null
    for (let h = lo; h <= hi; h++) {
      strokes.set(h, axis === angle ? { turn: amount } : { ratio: gain(amount) })
    }
  }

  function adjust(wave, share) {
    if (profile) return profile(wave, share)
    const changes = new Map()
    for (const [h, edit] of strokes) {
      const before = wave.level(h)
      const after = edit.ratio == null ? before + (edit.add ?? 0) : before * edit.ratio
      const level = before + (after - before) * share
      const phase = wave.phase(h) + (edit.turn ?? 0) * share
      changes.set(h, { level, phase })
    }
    return changes
  }

  // wide edits can touch half a million samples. keep the chosen frame
  // live while drawing and expand to other waves just once on release.
  const deferred = scope.length * active.samples.length > 16384
  function apply(row, preview = false) {
    for (const entry of scope) {
      const { i, share } = entry
      if (deferred && preview && i !== index) continue
      const wave = (entry.wave ??= spectrumOf(entry.samples))
      row[i].samples = replaceHarmonics(wave, adjust(wave, share))
    }
  }

  return { active, draw, move, apply, deferred }
}
