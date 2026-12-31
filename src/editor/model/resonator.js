import { limits, defs, fields } from '../../knf/patch/catalog.js'
import { scaledUnit } from '../fabric/parameter.js'
import { notes } from './notes.js'
import { clamp, copy } from './patch.js'
import { fitRing } from './ring.js'
import { degrees, fitPhrase } from './scales.js'

export const strikeName = (model) => defs.body.strikeMap.options[model.strikeMap]
export const axes = ['Level', 'Tune', 'Ring']

export function bodySettings(modes, read) {
  const model = { modes }
  for (const k of fields.body) model[k] = read(k)
  return model
}

export function modeShape(levels = [1, 0.82, 0.63, 0.56, 0.47, 0.39, 0.3, 0.23]) {
  return { levels, cents: Array(limits.modes).fill(0), lengths: Array(limits.modes).fill(1) }
}

// Base the pitch axis on the instrument's full tuning range
// so changing the highest note can't move the next one under the finger.
export function barTuning(drawing, rows) {
  const base = rows.map((r, i) => notes.naturalKey(r.frequency, drawing.cents[i]))
  const octave = limits.modeCents / 100
  const low = Math.floor(Math.min(...base) - octave)
  const span = Math.ceil(Math.max(...base) + octave) - low
  const position = (cents, i) => (base[i] + cents / 100 - low) / span
  const value = (height, i) => {
    const key = Math.round(low + height * span)
    const at = clamp(key, ...notes.keyRange(base[i], limits.modeCents))
    return (at - base[i]) * 100
  }
  const root = base[0] + drawing.cents[0] / 100
  function tune(steps) {
    const cents = steps.map((step, i) =>
      i
        ? clamp((root + step - base[i]) * 100, -limits.modeCents, limits.modeCents)
        : drawing.cents[0]
    )
    return { cents, keys: steps.map((step) => root + step) }
  }
  // Keep the first note exactly where the player put it. On a stretched
  // body some bars can't reach consecutive notes. Find the shortest
  // playable run, then distribute the skipped degrees across it.
  function run(intervals) {
    const bounds = base.map((key) => notes.keyRange(key - root, limits.modeCents))
    const keys = degrees(intervals, bounds.at(-1)[1])
    const first = []
    for (const [low, high] of bounds) {
      const from = (first.at(-1) ?? -1) + 1
      const degree = keys.findIndex((n, i) => i >= from && n >= low)
      if (degree < 0 || keys[degree] > high) return
      first.push(degree)
    }
    const last = first.at(-1)
    let end = last
    const steps = [0]
    for (let i = first.length - 1; i > 0; i--) {
      const even = Math.round((last * i) / (first.length - 1))
      let degree = clamp(even, first[i], end)
      while (keys[degree] > bounds[i][1]) --degree
      steps[i] = keys[degree]
      end = degree - 1
    }
    return tune(steps)
  }
  function phrase(pitches) {
    const intervals = pitches.map((n) => n - pitches[0])
    const bounds = base.map((key, i) => (i ? [key - root - octave, key - root + octave] : [0, 0]))
    const steps = fitPhrase(intervals, bounds)
    if (steps?.some(Boolean)) return tune(steps)
  }
  return { position, value, run, phrase }
}

export function modeUnits(axis, drawing, index, ring) {
  if (axis === 'Tune') return notes.detuning(ring.frequency, drawing.cents[index])
  if (axis !== 'Ring') return
  const ms = scaledUnit('ms', ring.decay / (100 * drawing.lengths[index]))
  // Touch adds a loss rate. Use the engine's measured rate for both
  // directions so typing the displayed duration leaves the ring alone.
  const loss = 1 / ring.duration - 1 / ring.decay
  if (!loss) return ms
  return {
    unit: 'ms',
    from: (t) => (t * loss < 1 ? ms.from(t / (1 - t * loss)) : NaN),
    to: (v) => ms.to(v) / (1 + ms.to(v) * loss)
  }
}

export function copyRing(drawing, rows, i) {
  const { frequency, duration } = rows[i]
  // Carry the drawing's gain. Let the new mallet decide how hard to hit it.
  return { frequency, duration, level: drawing.levels[i] }
}

export function pasteRing(drawing, rows, selected, ring) {
  const fit = fitRing(
    drawing.cents,
    selected,
    1 / limits.modeShorten,
    limits.modeLengthen,
    (i) => ({
      cents: modeUnits('Tune', drawing, i, rows[i]).from(ring.frequency),
      length: modeUnits('Ring', drawing, i, rows[i]).from(ring.duration) / 100
    })
  )
  if (!fit) return
  const { i, cents, length } = fit
  const modes = copy(drawing)
  modes.cents[i] = cents
  modes.lengths[i] = length
  modes.levels[i] = ring.level
  return { modes, i }
}

const pitch = (hz, base) => 12 * Math.log2(hz / base)

// use the same log-frequency ruler for both bodies. keep the scale
// of a drag fixed even if one of the outer modes passes an edge.
export function resonanceScale(a, b) {
  const notes = [...a, ...b].map((r) => pitch(r.frequency, a[0].frequency))
  const lo = Math.min(...notes),
    hi = Math.max(...notes)
  const span = Math.max(28, (hi - lo) * 1.2)
  const start = (hi + lo - span) / 2
  return {
    span,
    at: (hz, ref) => (pitch(hz, ref) - start) / span
  }
}

export function alignments(targets, source, interval) {
  return targets
    .map(({ frequency }, i) => ({
      i,
      frequency,
      interval: interval + pitch(frequency, source.frequency)
    }))
    .filter(({ interval: v }) => v >= defs.body.interval.min && v <= defs.body.interval.max)
    .sort((a, b) => Math.abs(a.interval - interval) - Math.abs(b.interval - interval))
}

// fit each valley between samples so a one-third touch can silence the first
// two harmonics without eating into the third.
export function contactNodes(profile) {
  const last = profile.length - 1
  const nodes = []
  if (profile[0] < 1e-8) nodes.push(0)
  for (let i = 1; i < last; i++) {
    const a = profile[i - 1],
      b = profile[i],
      c = profile[i + 1]
    if (b > a || b >= c) continue
    const offset = (0.5 * (a - c)) / (a + c - 2 * b)
    nodes.push((i + offset) / last)
  }
  if (profile[last] < 1e-8) nodes.push(1)
  return nodes
}

// both views use the same ruler. leave room at each end to grab a point.
export const surfaceWidth = 0.95
export const across = (position) => 0.025 + position * surfaceWidth
export const along = (x) => (x - 0.025) / surfaceWidth

export function snapPosition(position, nodes, width) {
  const radius = 4 / (width * surfaceWidth)
  return [0, ...nodes, 1].find((node) => Math.abs(node - position) < radius) ?? position
}
