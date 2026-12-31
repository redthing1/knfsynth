import { math } from '../../host/wasm/module.js'
import { lfoClocks, lfoShapes } from '../../knf/patch/catalog.js'

const clocks = Object.keys(lfoClocks)
const shapes = Object.keys(lfoShapes)

export const lfoClock = (m) => clocks[m.clock]
export const lfoShape = (m) => shapes[m.type]
export const lfoSpan = (m) => (['random', 'drift'].includes(lfoShape(m)) ? 6 : 1)

export function firstKnot(m) {
  return 1 - ((m.phase * 0.01) % 1)
}

// Only the periodic shapes repeat in one turn. Draw the same window on a
// modulation source and its target, with vertical steps at the real crossings.
export function traceLfo(m, visit, start = 0, extra = 0) {
  const span = lfoSpan(m)
  const length = span + extra
  if (lfoShape(m) === 'random') {
    let level = math.lfo(m, start)
    visit(0, level)
    for (let step = firstKnot(m); step < length; step += 1) {
      visit(step / span, level)
      level = math.lfo(m, start + step + 0.5)
      visit(step / span, level)
    }
    visit(length / span, level)
    return
  }
  const segments = span === 1 ? 280 : length * 40
  for (let i = 0; i <= segments; i++) {
    const turn = (length * i) / segments
    visit(turn / span, math.lfo(m, start + turn))
  }
}
