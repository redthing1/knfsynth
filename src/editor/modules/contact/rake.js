import { positions } from '../../model/contact_surface.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { param, signal, val } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { live, activePlot } from '../../workspace/live.js'
import { showParam } from '../../workspace/readout.js'
import { grainLights, index, listenContacts, nearestHit, points } from './state.js'
import { markMenu } from './steps.js'

export const handPosition = (m, info) =>
  info?.cursor?.[m.id] ?? signal(m, 'seek', info?.controls) * 0.01

// Strike times become fixed positions. Moving the hand is independent of
// the duration and pitch of a hit already in flight.
export function rakeStrip(m, take) {
  const plot = canvas(
    'Drag to strike · M for one ' + (take ? 'grain' : 'ridge') + ' · Shift through part',
    'rake-strip'
  )
  const stems = plot.trace('teeth')
  const tips = plot.trace('main-line')
  const light = take && grainLights(plot, take)
  const current = plot.trace('heard-grain')
  const hand = plot.trace('contact-hand')
  const base = plot.trace('base-line')
  const position = param(m, 'seek')
  let marks = []

  function layout() {
    const rows = points(m)
    const places = positions(rows)
    let bars = '',
      tops = ''
    marks = rows.map((p, i) => {
      const x = places[i] * 0.01
      const y = 0.8 - 0.7 * Math.sqrt(Math.abs(p.level) * 0.01)
      const mark = plotPoint(x, 0.95, true) + plotPoint(x, y, false)
      bars += mark
      tops += plotPoint(x - 0.008, y, true) + 'h5.76'
      return { start: x, mark }
    })
    stems(bars)
    tips(tops)
    move()
  }

  function move(info) {
    const start = val(m, 'seek') * 0.01
    const x = handPosition(m, info)
    base(Math.abs(x - start) < 0.008 ? '' : plotPoint(start, 0.9, true) + 'V12')
    hand(plotPoint(x, 1, true) + 'V0m-4 0h8l-4 10Z')
    current(marks[index(m)]?.mark || '')
    light?.(info, marks)
  }

  const nearest = (x) => nearestHit(marks, x)
  listenContacts(plot, m, take || m, nearest, (i) => marks[i].start)
  plotField(plot, m, () => 'seek')
  markMenu(plot, m, nearest)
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
