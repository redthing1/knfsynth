import { math } from '../../../host/wasm/module.js'
import { div, row, span } from '../../fabric/elements.js'
import { canvas } from '../../fabric/plot.js'
import { frameAt } from '../../model/wavetable.js'
import { editor, signal, val } from '../../workspace/context.js'
import { drag, choice, number, toggle } from '../../workspace/controls.js'
import { activePlot, live } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { beatMenu } from '../beats.js'
import { grid } from './actions.js'
import { frameAnchors } from './scan.js'
import { travelField } from './spectrum.js'

const start = ['seek', 'row']
const end = ['end', 'endRow']
const multi = (m) => grid(m).rows.length > 1
const point = (m, [x, y], controls) => [
  signal(m, x, controls) * 0.01,
  multi(m) ? 1 - signal(m, y, controls) * 0.01 : 0.5
]

const fromKeys = (m) => (val(m, 'reverse') ? end : start)
const toKeys = (m) => (val(m, 'reverse') ? start : end)

function place(m, keys, p) {
  const table = grid(m)
  let x = p.x,
    y = 1 - p.y
  if (p.ev.shiftKey) {
    const { i, row } = frameAt(table, null, x, y)
    x = table.rows[row].frames[i].at
    y = table.rows[row].at
  }
  editor.session.update(m, keys[0], x * 100)
  if (multi(m)) editor.session.update(m, keys[1], y * 100)
}

function gesture(m, plot) {
  return drag(
    plot,
    'Draw scan',
    (p) => {
      const distance = ([x, y]) => Math.hypot((x - p.x) * p.w, multi(m) ? (y - p.y) * p.h : 0)
      const a = distance(point(m, start))
      const b = distance(point(m, end))
      const handle = Math.min(a, b) < 10 ? (a < b ? start : end) : null
      return { handle, origin: p }
    },
    (p, stroke) => {
      const { handle, origin } = stroke
      const distance = Math.hypot(p.dx * p.w, p.dy * p.h)
      if (handle && !distance && !p.ev.shiftKey) return
      if (!handle && distance > 4 && !stroke.drawn) {
        place(m, fromKeys(m), origin)
        stroke.drawn = true
      }
      const keys = handle || toKeys(m)
      place(m, keys, p)
      if (keys === toKeys(m) && val(m, 'clock') === 3) editor.session.update(m, 'clock', 0)
      const percent = (k) => +val(m, k).toFixed(1) + '%'
      read(
        keys === fromKeys(m) ? 'Start' : 'End',
        percent(keys[0]) + (multi(m) ? ' · Row ' + percent(keys[1]) : '')
      )
    }
  )
}

function map(m) {
  const name = 'Drag between waves to scan · drag either end to move it · Shift snaps to waves'
  const legend = multi(m)
    ? 'Brighter cells have stronger upper harmonics'
    : 'Higher harmonics above'
  const plot = canvas(name + ' · ' + legend, 'scan-map travel-map')
  const field = travelField(plot, multi(m))
  const anchors = frameAnchors(m, plot, true)
  const line = plot.trace('travel-line')
  const active = plot.trace('travel-active')
  const first = plot.handle('', 'travel-start')
  const last = plot.handle('', 'travel-end')
  const mark = Array.from({ length: 7 }, () => plot.handle('', 'travel-mark'))
  const head = plot.handle('', 'scan-centre')
  const home = plot.handle('', 'scan-centre')
  head(-1, 0)
  home(-1, 0)
  const segment = ([x, y], [u, v]) => 'M' + 360 * x + ' ' + 100 * y + 'L' + 360 * u + ' ' + 100 * v
  let path

  live(plot, () => {
    field(grid(m).rows)
    anchors.paint()
    const [x, y] = point(m, fromKeys(m))
    const [u, v] = point(m, toKeys(m))
    first(x, y)
    last(u, v)
    plot.classList.toggle('manual', val(m, 'clock') === 3)
    path = segment([x, y], [u, v])
    line(path)
    const curve = val(m, 'curve')
    mark.forEach((dot, i) => {
      const t = math.response({ curve }, (i + 1) / (mark.length + 1))
      dot(x + (u - x) * t, y + (v - y) * t)
    })
  })
  activePlot(plot, m, (info) => {
    const scan = info?.scan?.[m.id]
    if (scan?.seek == null) {
      active('')
      if (info) head(...point(m, start, info.controls))
      else head(-1, 0)
      home(-1, 0)
      head.element.style.opacity = ''
      return
    }
    const from = point(m, fromKeys(m), info.controls)
    const playing = segment(from, point(m, toKeys(m), info.controls))
    active(playing === path ? '' : playing)
    head(scan.seek * 0.01, multi(m) ? 1 - scan.row * 0.01 : 0.5)
    head.element.style.opacity = 1 - scan.home
    if (scan.home) {
      home(...from)
      home.element.style.opacity = scan.home
    } else home(-1, 0)
  })
  return gesture(m, plot)
}

function coordinates(m, label, keys) {
  return row(
    'travel-pair',
    span('pair-name', label),
    number(m, keys[0]),
    multi(m) && number(m, keys[1])
  )
}

export function travel(m) {
  const flip = toggle(m, 'reverse', { text: 'Reverse' })
  const a = coordinates(m, 'Start', start)
  const b = coordinates(m, 'End', end)
  const ends = live(div('travel-ends', a, b), (el) => {
    const back = !!val(m, 'reverse')
    el.classList.toggle('reversed', back)
    a.firstChild.textContent = back ? 'End' : 'Start'
    b.firstChild.textContent = back ? 'Start' : 'End'
  })
  const modes = choice(m, 'clock', { group: true })
  return row(
    'module-content travel-content',
    row(
      'travel-panel',
      map(m),
      div(
        'parameters',
        multi(m) && row('travel-labels', span('', 'Position'), span('', 'Row')),
        ends
      )
    ),
    row('travel-options', modes, row('travel-units', flip, beatMenu(m)))
  )
}
