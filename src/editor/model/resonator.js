import { limits } from '../../knf/patch/catalog.js'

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
