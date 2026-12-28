import { limits } from '../../knf/patch/catalog.js'

export function modeShape(levels = [1, 0.82, 0.63, 0.56, 0.47, 0.39, 0.3, 0.23]) {
  return { levels, cents: Array(limits.modes).fill(0), lengths: Array(limits.modes).fill(1) }
}
