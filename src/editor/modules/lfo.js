import { math } from '../../host/wasm/module.js'
import { mark } from '../fabric/elements.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { lfoClock, lfoShape, lfoSpan, traceLfo } from '../model/lfo.js'
import { editor, tempo } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { cursor, live, plotChanges } from '../workspace/live.js'

export function lfo(m) {
  const plot = canvas('', 'bipolar')
  const line = plot.trace()
  const locator = plot.handle('Phase', 'locator')
  const keys = ['type', 'phase', 'bend', 'seed']
  let turn
  const draw = plotChanges(m, keys, (model, _, start) => {
    let d = ''
    traceLfo(
      model,
      (x, value) => {
        d += plotPoint(x, 0.5 - 0.41 * value)
      },
      start,
      lfoSpan(model) > 1 ? 1 : 0
    )
    line(d)
    const axis = lfoShape(m) === 'random' ? 'seed' : 'skew'
    mark(plot, 'Phase ↔ · ' + axis + ' ↕')
  })

  function show() {
    const span = lfoSpan(m)
    // draw one extra interval. move the path between knots, avoiding a
    // new set of samples on each animation frame.
    let x = turn ?? 0
    const left = span > 1 && (x < 0 || x > 2) ? x - 2 : 0
    const start = Math.floor(left)
    draw(null, start)
    const shift = ((start - left) * 360) / span
    line.element.setAttribute('transform', 'translate(' + shift.toFixed(2) + ' 0)')
    if (span === 1) x -= Math.floor(x)
    locator(turn == null ? -1 : (x - left) / span, 0)
  }

  live(plot, show)
  cursor(plot, (info, elapsed) => {
    const at = info?.cursor?.[m.id]
    turn = at
    if (at != null && lfoClock(m) !== 'strike') {
      turn += (elapsed * 0.001) / math.duration(editor.session.p, m, tempo())
    }
    show()
  })
  drag(
    plot,
    'Shape ' + m.name,
    () => ({ phase: m.phase, bend: m.bend, seed: m.seed }),
    (q, base) => {
      const { dx, dy } = q.travel()
      editor.session.update(m, 'phase', base.phase - dx * 100 * lfoSpan(m))
      if (lfoShape(m) === 'random')
        editor.session.update(m, 'seed', base.seed + Math.round(dy * 16))
      else editor.session.update(m, 'bend', base.bend - dy * 140)
    }
  )
  return plot
}
