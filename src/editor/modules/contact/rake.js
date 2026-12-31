import { canvas, plotPoint } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { param, signal, val } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { live, activePlot } from '../../workspace/live.js'
import { showParam } from '../../workspace/readout.js'
import { listenContacts, points } from './state.js'

// Strike times become fixed positions. Moving the hand is independent of
// the duration and pitch of a hit already in flight.
export function rakeStrip(m) {
  const plot = canvas('Drag across to strike · M to hear one contact', 'rake-strip')
  const stems = plot.trace('teeth')
  const tips = plot.trace('main-line')
  const hand = plot.trace('contact-hand')
  const base = plot.trace('base-line')
  const position = param(m, 'seek')
  let marks = []

  function layout() {
    const rows = points(m)
    const last = Math.max(...rows.map((p) => p.at))
    let bars = '',
      tops = ''
    marks = rows.map((p) => {
      const x = last ? 0.06 + 0.88 * (p.at / last) : 0.5
      const y = 0.8 - 0.7 * Math.sqrt(Math.abs(p.level) * 0.01)
      bars += plotPoint(x, 0.95, true) + plotPoint(x, y, false)
      tops += plotPoint(x - 0.008, y, true) + 'h5.76'
      return x
    })
    stems(bars)
    tips(tops)
    move()
  }

  function move(info) {
    const start = val(m, 'seek') * 0.01
    const x = info?.cursor?.[m.id] ?? signal(m, 'seek', info?.controls) * 0.01
    base(Math.abs(x - start) < 0.008 ? '' : plotPoint(start, 0.9, true) + 'V12')
    hand(plotPoint(x, 1, true) + 'V0m-4 0h8l-4 10Z')
  }

  listenContacts(plot, m, m, (x) =>
    marks.reduce(
      (nearest, p, i) => (Math.abs(x - p) < Math.abs(x - marks[nearest]) ? i : nearest),
      0
    )
  )
  plotField(plot, m, () => 'seek')
  drag(
    plot,
    'Rake',
    () => position.value,
    (p, start) => {
      position.set(clamp(p.ev.shiftKey ? start + 100 * p.travel('x').dx : p.x * 100, 0, 100))
      showParam(position)
    }
  )
  activePlot(plot, m, move)
  return live(plot, layout)
}
