import { limits, defs } from '../../knf/patch/catalog.js'

import { scaledUnit } from '../fabric/parameter.js'

export const axes = ['Level', 'Tune', 'Ring']

export function modeShape(levels = [1, 0.82, 0.63, 0.56, 0.47, 0.39, 0.3, 0.23]) {
  return { levels, cents: Array(limits.modes).fill(0), lengths: Array(limits.modes).fill(1) }
}

export function modeUnits(axis, drawing, index, ring) {
  if (axis === 'Ring') return scaledUnit('ms', ring.decay / (100 * drawing.lengths[index]))
  if (axis === 'Tune') {
    const hz = ring.frequency / 2 ** (drawing.cents[index] / 1200)
    return {
      unit: 'Hz',
      from: (value) => 1200 * Math.log2(value / hz),
      to: (value) => hz * 2 ** (value / 1200)
    }
  }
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
