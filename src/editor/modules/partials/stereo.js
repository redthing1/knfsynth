import { menu } from '../../fabric/controls.js'
import { cmd, div, row, span } from '../../fabric/elements.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { symbol } from '../../fabric/symbols.js'
import { clamp } from '../../model/patch.js'
import { editor, param, val } from '../../workspace/context.js'
import { drag, pair, plotField } from '../../workspace/controls.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { live } from '../../workspace/live.js'
import { showParam } from '../../workspace/readout.js'
import { spectrumMeter } from './spectrum.js'
import { choose, data, frame, height as level, index } from './state.js'

const scale = 0.00435
const across = (pan) => 0.5 + scale * pan
const height = (i, low, high) => (high === low ? 0.5 : 0.9 - (0.8 * (i - low)) / (high - low))

function commands(m, single) {
  const set = (label, first, last) =>
    cmd(label, () => {
      const s = editor.session
      s.begin(label, m)
      s.update(m, 'firstPan', first)
      if (!single) s.update(m, 'lastPan', last)
      s.finish()
    })
  const centre = set('Centre', 0, 0)
  return single
    ? [centre]
    : [set('Spread', -100, 100), set('Flip sides', val(m, 'lastPan'), val(m, 'firstPan')), centre]
}

function place(plot, m, members) {
  const side = (y) => (members.length === 1 || y >= 0.5 ? 'firstPan' : 'lastPan')
  plotField(plot, m, ({ y }) => members.length && side(y))
  plot.plotActions = () => (members.length ? commands(m, members.length === 1) : [])
  drag(
    plot,
    'Pan group',
    ({ x, y, w }) => {
      if (!members.length) return false
      const first = val(m, 'firstPan'),
        last = val(m, 'lastPan')
      if (members.length > 1 && Math.abs(y - 0.5) < 0.14) return { first, last, owner: m }
      const control = param(m, side(y))
      const origin = Math.abs(x - across(control.value)) * w < 10 ? across(control.value) : x
      return { control, origin, owner: m }
    },
    (q, { control, origin, first, last }) => {
      const dx = q.travel('x').dx
      if (control) {
        control.set((origin + dx - 0.5) / scale)
        showParam(control)
        return
      }
      // keep the interval intact when either end reaches a rail.
      const delta = clamp(dx / scale, -100 - Math.min(first, last), 100 - Math.max(first, last))
      editor.session.update(m, 'firstPan', first + delta)
      editor.session.update(m, 'lastPan', last + delta)
    }
  )
  listenAcross(plot, m, 'partial', {
    at: (_, y) => {
      const distance = (i) => Math.abs(y - height(i, members[0], members.at(-1)))
      return members.reduce(
        (best, i) => (distance(i) < distance(best) ? i : best),
        members[0] ?? index(m)
      )
    },
    current: () => index(m),
    select: (i) => choose(m, i)
  })
}

export function stereo(m) {
  const members = []
  const plot = canvas('Pan the ends · Drag the middle to move both · M to listen', 'partial-pan')
  const first = plot.handle('First pan', 'pan-pin')
  const last = plot.handle('Last pan', 'pan-pin')
  plot.trace('pan-grid')('M180 0v100')
  const line = plot.trace('pan-link')
  const dots = plot.trace('pan-dots')
  const lit = plot.trace('pan-dots lit')
  const selected = plot.trace('pan-focus')
  const choosePan = menu('Group pan', () => commands(m, members.length === 1), 'Pan')
  choosePan.append(symbol('down'))
  const end = pair(m, 'lastPan', 'Last')
  const controls = row('group-pans', choosePan, pair(m, 'firstPan', 'First'), end)
  const empty = span('pan-empty', 'Select harmonics')
  place(plot, m, members)

  function paint(_, levels, { pans }) {
    if (!members.length) return
    const low = members[0],
      high = members.at(-1)
    const x = (i) => across(pans[i]),
      y = (i) => height(i, low, high)
    const point = (i) => plotPoint(x(i), y(i), true)

    let marks = '',
      active = '',
      focus = ''
    for (const i of members) {
      const dot = point(i) + 'h.1'
      marks += dot
      const strength = level(levels[i])
      if (strength)
        active += plotPoint(x(i) - strength / 60, y(i), true) + 'h' + (strength * 12).toFixed(2)
      if (i === index(m)) focus = dot
    }
    line(point(low) + plotPoint(x(high), y(high), false))
    dots(marks)
    lit(active)
    selected(focus)
  }

  const rest = spectrumMeter(m, plot, () => frame(m).at, paint)
  live(plot, () => {
    members.length = 0
    data(m).group.forEach((on, i) => {
      if (on) members.push(i)
    })
    plot.classList.toggle('empty', !members.length)
    empty.hidden = !!members.length
    controls.hidden = !members.length
    end.hidden = members.length < 2
    if (!members.length) return
    const low = members[0],
      high = members.at(-1)
    first(across(val(m, 'firstPan')), height(low, low, high))
    last(low === high ? -1 : across(val(m, 'lastPan')), height(high, low, high))
    first.element.textContent = low + 1
    last.element.textContent = high + 1
    rest()
  })
  return div('bank-stereo', plot, controls, empty)
}
