import { span } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { ms } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { param, signal } from '../workspace/context.js'
import { dragAxis, plotField } from '../workspace/controls.js'
import { live, activePlot } from '../workspace/live.js'

export function transpose(m) {
  const g = canvas('Interval ↔ · Window ↕', 'interval')
  const interval = param(m, 'tune')
  const window = param(m, 'time')
  const x = (st) => 0.04 + 0.92 * interval.fraction(st)
  const ticks = interval.stops.map((st) => plotPoint(x(st), 0.68, true) + 'v' + (st % 12 ? 5 : 10))
  g.trace('gate-line')(ticks.join(''))
  for (const st of interval.stops.filter((v) => v % 12 === 0)) {
    const label = span('multiple', 2 ** (st / 12) + '×')
    label.style.left = x(st) * 100 + '%'
    g.append(label)
  }
  const shade = g.trace('shade')
  const stem = g.trace('motion-line')
  const shift = g.trace()
  const point = g.handle('Interval')
  const size = g.handle('Window', 'node delay')
  function draw(info) {
    const st = signal(m, 'tune', info?.controls)
    const msWindow = signal(m, 'time', info?.controls)
    const y = 0.57 - 0.46 * window.fraction(msWindow)
    const start = plotPoint(0.5, 0.68, true)
    const corner = plotPoint(0.5, y, false)
    const end = plotPoint(x(st), y, false)
    stem(start + corner)
    shift(plotPoint(0.5, y, true) + end)
    shade(start + corner + end + plotPoint(x(st), 0.68, false) + 'Z')
    point(x(st), y)
    size(0.5, y)
    g.text((st > 0 ? '+' : '') + interval.format(st) + ' · ' + ms(msWindow))
  }
  live(g, () => draw(null))
  activePlot(g, m, draw)
  plotField(g, m, ({ x, y }) => (Math.abs(x - 0.5) < 0.05 && y < 0.68 ? 'time' : 'tune'))
  resetGesture(g, (e) => g.fieldAt({ x: e.clientX, y: e.clientY }))
  return dragAxis(g, m, 'Pitch shift', 'tune', 'time')
}
