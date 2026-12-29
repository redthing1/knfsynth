import { clamp } from '../model/patch.js'

// Both the recorder and the sampler use non-destructive, reversible cuts.
export function cutDisplay(plot) {
  const wave = plot.trace('take-wave')
  const mask = plot.trace('take-mask')
  const line = plot.trace('main-line')
  const start = plot.handle('Start')
  const end = plot.handle('End')
  function draw(a, b) {
    start(a, 0.18)
    end(b, 0.82)
    const lo = Math.min(a, b) * 360
    const hi = Math.max(a, b) * 360
    mask('M0 0H' + lo + 'V100H0ZM360 0H' + hi + 'V100H360Z')
    line('M' + 360 * a + ' 0V100M' + 360 * b + ' 0V100')
  }
  return { wave, draw }
}

export function cutAt(q, a, b) {
  const x = q.x * 100
  const da = Math.abs(x - a)
  const db = Math.abs(x - b)
  const inner = Math.min(da, db) * q.w > 1100 && (a - x) * (b - x) < 0
  const key = Math.abs(da - db) < 0.1 ? (q.y > 0.5 ? 'end' : 'start') : da < db ? 'start' : 'end'
  return { a, b, inner, key }
}

export function moveCut(q, { a, b, inner, key }, set) {
  const d = q.travel('x').dx * 100
  if (!inner) set(key, clamp((key === 'start' ? a : b) + d, 0, 100))
  else {
    const offset = clamp(d, -Math.min(a, b), 100 - Math.max(a, b))
    set('start', a + offset)
    set('end', b + offset)
  }
}
