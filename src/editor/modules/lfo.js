import { math } from '../../host/wasm/module.js'
import { mark } from '../fabric/elements.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { firstKnot, lfoClock, lfoShape, lfoSpan, traceLfo } from '../model/lfo.js'
import { editor, tempo } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { cursor, live, plotChanges } from '../workspace/live.js'

function y(value) {
  return 0.5 - 0.41 * value
}

function knots(m, span) {
  if (span === 1) return ''
  let d = ''
  for (let i = firstKnot(m); i < span + 1; i++) {
    d += plotPoint(i / span, 0, true) + 'V100'
  }
  return d
}

export function lfo(m) {
  const plot = canvas('', 'bipolar')
  const grid = plot.trace('lfo-grid')
  const line = plot.trace()
  const others = plot.trace('lfo-keys')
  const current = plot.trace('lfo-focus')
  const locator = plot.handle('Phase', 'locator')
  const keys = ['type', 'phase', 'bend', 'seed']
  let turn, phases, advance
  const draw = plotChanges(m, keys, (model, _, start) => {
    const span = lfoSpan(model)
    plot.style.setProperty('--grid-x', span > 1 ? '0' : '')
    grid(knots(model, span))
    let d = ''
    traceLfo(
      model,
      (x, value) => {
        d += plotPoint(x, y(value))
      },
      start,
      span > 1 ? 1 : 0
    )
    line(d)
    const axis = lfoShape(m) === 'random' ? 'seed' : 'skew'
    mark(plot, 'Phase ↔ · ' + axis + ' ↕')
  })

  function show() {
    const span = lfoSpan(m)
    // draw one extra interval. move the path between knots, avoiding a
    // new set of samples on each animation frame.
    const at = turn ?? 0
    const scrolling = turn != null && (lfoClock(m) === 'song' || at < 0 || at > 2)
    const left = span > 1 && scrolling ? at - 2 : 0
    const start = Math.floor(left)
    draw(null, start)
    const shift = ((start - left) * 360) / span
    const move = 'translate(' + shift.toFixed(2) + ' 0)'
    for (const path of [line, grid]) {
      if (path.element.getAttribute('transform') !== move)
        path.element.setAttribute('transform', move)
    }

    const x = span === 1 ? at - Math.floor(at) : (at - left) / span
    locator(turn == null ? -1 : x, 0)
    current(turn == null ? '' : plotPoint(x, y(math.lfo(m, turn)), true) + 'h0')

    // Independent walks share the present, but each has its own height.
    let points = ''
    if (phases) {
      for (const phase of phases) {
        const at = phase + advance
        const place = span === 1 ? at - Math.floor(at) : x
        points += plotPoint(place, y(math.lfo(m, at)), true) + 'h0'
      }
    }
    others(points)
  }

  live(plot, show)
  cursor(plot, (info, elapsed) => {
    const at = info?.cursor?.[m.id]
    advance =
      at != null && lfoClock(m) !== 'strike'
        ? (elapsed * 0.001) / math.duration(editor.session.p, m, tempo())
        : 0
    turn = at == null ? null : at + advance
    phases = info?.otherPhases?.[m.id]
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
        editor.session.update(m, 'seed', base.seed - Math.round(dy * 16))
      else editor.session.update(m, 'bend', base.bend - dy * 140)
    }
  )
  return plot
}
