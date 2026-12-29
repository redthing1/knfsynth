import { param } from '../../workspace/context.js'
import { pair } from '../../workspace/controls.js'
import { read } from '../../workspace/readout.js'
import { waveHeight } from '../source_trace.js'

const turn = (x) => x - Math.floor(x)
const vertical = (x) => 'M' + (360 * x).toFixed(2) + ' 0V100'

// the region straddles the seam whenever its right edge wraps first.
function region(left, right) {
  const start = (360 * left).toFixed(2)
  const end = (360 * right).toFixed(2)
  return left < right
    ? 'M' + start + ' 0H' + end + 'V100H' + start + 'Z'
    : 'M0 0H' + end + 'V100H0ZM' + start + ' 0H360V100H' + start + 'Z'
}

export function pullGesture(plot, source) {
  const point = param(source, 'pullPoint')
  const amount = param(source, 'pull')
  const span = param(source, 'pullSpan')
  const range = plot.trace('pull-range')
  plot.svg.prepend(range.element)
  const edges = plot.trace('pull-edges')
  const line = plot.trace('warp-guide')
  const start = plot.handle('Point', 'node pull-start')
  const low = plot.handle('Span', 'node pull-grip')
  const high = plot.handle('Span', 'node pull-grip')
  const handle = plot.handle('Pull', 'node warp-point')
  let shape

  function show(on) {
    if (on) return
    for (const mark of [start, low, high, handle]) mark.element.hidden = true
    for (const path of [range, edges, line]) path('')
  }

  function measure(tone, { after, depth, travel }, scale) {
    const radius = tone.pullSpan / 200
    const origin = tone.pullPoint / 100
    const centre = turn(origin + (radius * travel * depth) / 100)
    const y = waveHeight(after, centre * (after.length - 1), scale)
    const left = turn(centre - radius)
    const right = radius === 0.5 ? left : turn(centre + radius)
    return { origin, centre, y, travel, left, right }
  }

  function paint(tone, wave) {
    shape = wave.mark
    const { left, right, origin, centre, y } = shape
    range(region(left, right))
    edges(vertical(left) + vertical(right))
    line(vertical(origin))
    start(origin, 0.9)
    low(left, 0.12)
    high(right, 0.12)
    handle(centre, y)
  }

  function hit(p) {
    const reach = p.ev?.pointerType === 'touch' ? 14 : 8
    const distance = (x, y) => Math.hypot((p.x - x) * p.w, (p.y - y) * p.h)
    const { left, right, origin, centre, y } = shape
    const a = distance(left, 0.12)
    const b = distance(right, 0.12)
    const pin = distance(origin, 0.9)
    const dot = distance(centre, y)
    if (Math.min(a, b) < Math.min(reach, pin, dot)) return { key: 'pullSpan', side: a < b ? -1 : 1 }
    if (pin < Math.min(reach, dot)) return { key: 'pullPoint' }
    return { key: 'pull', grab: dot < reach || p.ev?.shiftKey }
  }

  function begin(p) {
    if (!shape) return false
    const { key, side, grab } = hit(p)
    const { left, right, travel } = shape
    const original = point.value
    const width = span.value
    const depth = amount.value
    const reach = (width / 200) * travel
    return (q) => {
      const { dx } = q.travel('x')
      if (key === 'pullSpan') {
        // at full width the grips meet. let either direction narrow it.
        const direction = left === right ? (dx > 0 ? -1 : 1) : side
        span.set(width + (200 * dx) / (direction + (travel * depth) / 100))
        read('Span', span.format())
      } else if (key === 'pullPoint') {
        point.set(dx ? 100 * turn(original / 100 + dx) : original)
        read('Point', point.format())
      } else {
        if (!grab) point.set(p.x * 100)
        amount.set((grab ? depth : 0) + (100 * dx) / reach)
        read('Point ' + point.format(), 'Pull ' + amount.format())
      }
    }
  }
  return {
    fields: [pair(source, 'pullPoint'), pair(source, 'pull'), pair(source, 'pullSpan')],
    show,
    measure,
    paint,
    begin,
    field: (p) => (shape ? hit(p).key : 'pull'),
    hint: 'Drag wave to pull · Ends set span · Shift for fine'
  }
}
