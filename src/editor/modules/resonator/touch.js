import { math } from '../../../host/wasm/module.js'
import { cmd, div, mark, row, span } from '../../fabric/elements.js'
import { resetGesture } from '../../fabric/input.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { freq, ms } from '../../fabric/parameter.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { contactNodes, across, along, surfaceWidth, snapPosition } from '../../model/resonator.js'
import { param } from '../../workspace/context.js'
import { choice, drag, plotField } from '../../workspace/controls.js'
import { tap } from '../../workspace/listening.js'
import { activePlot, live } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { modeBars } from './bars.js'
import { modePicker } from './selection.js'
import { measure } from './tuning.js'

const caption = ['Along string', 'Along plate', 'Centre → Rim', 'Around rim']
const up = (level) => 0.91 - 0.82 * level

// the contact has no leverage where the two sides of the ribbon meet.
function ribbon(power) {
  let top = '',
    bottom = ''
  const x = (n) => across(n / (power.length - 1))
  for (let i = 0; i < power.length; i++) {
    const j = power.length - i - 1
    top += plotPoint(x(i), up(0.5 + 0.48 * Math.sqrt(power[i])), i === 0)
    bottom += plotPoint(x(j), up(0.5 - 0.48 * Math.sqrt(power[j])), false)
  }
  return top + bottom + 'Z'
}

function contactMap(m, plot, picker, label) {
  const spot = param(m, 'spot')
  const press = param(m, 'press')
  const contour = plot.trace('touch-surface')
  const area = plot.trace('touch-area')
  const guide = plot.trace('base-line')
  const marks = plot.trace('touch-nodes')
  const line = plot.trace('touch-line')
  const playing = plot.trace('touch-played')
  const grip = plot.handle('Press')
  let mode, geometry, nodes
  const x = (v) => (360 * across(v)).toFixed(2)
  const y = (v) => (100 * up(v)).toFixed(2)
  function paint(model) {
    if (mode !== picker.view.i || geometry !== model.mode) {
      geometry = model.mode
      mode = picker.view.i
      const profile = math.touchProfile(geometry, mode)
      contour(ribbon(profile))
      nodes = contactNodes(profile)
      marks(nodes.map((v) => 'M' + x(v) + ' 88v6').join(''))
      label.textContent = caption[geometry]
    }
    const at = model.spot / 100
    const amount = model.press / 100
    const half = model.breadth / 200
    const region = (a, b) => 'M' + x(a) + ' 5H' + x(b) + 'V95H' + x(a) + 'Z'
    let footprint = half ? region(Math.max(0, at - half), Math.min(1, at + half)) : ''
    if (geometry === 3 && at - half < 0) footprint += region(1 + at - half, 1)
    if (geometry === 3 && at + half > 1) footprint += region(0, at + half - 1)
    area(footprint)
    const base = spot.fraction()
    guide('M' + x(base) + ' 9V91')
    grip(across(base), up(press.fraction()))
    line('M' + x(base) + ' 91V' + y(press.fraction()))
    const active = spot.value !== model.spot || press.value !== model.press
    playing(active ? 'M' + x(at) + ' 91V' + y(amount) + 'm-5 0h10' : '')
  }

  plotField(plot, m, ({ x, w }) =>
    Math.abs(x - across(spot.fraction())) * w < 10 ? 'press' : 'spot'
  )
  onContext(plot, (_, point) => {
    const locations = nodes.map((v) => {
      const name =
        geometry === 2 && v === 0
          ? 'Centre'
          : geometry === 2 && v === 1
            ? 'Rim'
            : spot.format(100 * v)
      return cmd(name, () => spot.set(100 * v))
    })
    return openCommands(
      plot,
      'Nodes · #' + (mode + 1),
      [
        ...locations,
        { ...cmd('Lift hand', () => press.reset()), disabled: !press.value, separate: true }
      ],
      point
    )
  })
  resetGesture(plot, () => press)
  drag(
    plot,
    'Touch ' + m.name,
    ({ x, y, w, h, ev }) => {
      const near =
        Math.hypot((x - across(spot.fraction())) * w, (y - up(press.fraction())) * h) < 12
      if (near || ev.shiftKey)
        return { at: spot.fraction(), amount: press.fraction(), relative: true }
      return { at: along(x), amount: (0.91 - y) / 0.82 }
    },
    (q, start) => {
      const { dx, dy, fine } = q.travel()
      const position = clamp(start.at + dx / surfaceWidth)
      const snap = !fine && (!start.relative || dx)
      spot.set(100 * (snap ? snapPosition(position, nodes, q.w) : position))
      press.set(100 * clamp(start.amount - dy / 0.82))
      read('Point ' + spot.format(), 'Press ' + press.format())
    }
  )
  return paint
}

export function touch(m) {
  const plot = canvas('Point ↔ · Press ↕ · Shift for fine movement', 'touch-map')
  const bars = canvas('Ring time · Choose a mode · M to listen', 'touch-bars')
  const picker = modePicker(m, bars)
  const label = span('touch-caption')
  const detail = span('touch-detail')
  const map = contactMap(m, plot, picker, label)
  const duration = (ring) => ms(ring.decay) + ' → ' + ms(ring.duration)
  const levels = modeBars(bars, picker, duration)
  function paint(info) {
    const { model, rows } = measure(m, info)
    const ring = rows[picker.view.i]
    const time = ms(ring.duration)
    const f = freq(ring.frequency)
    const text = f + ' · ' + time
    if (detail.textContent !== text) detail.textContent = text
    const hint = f + ' · ' + duration(ring)
    if (detail.title !== hint) mark(detail, hint)
    map(model)
    const longest = Math.max(...rows.map((r) => r.decay))
    const height = (t) => Math.log1p(t / 12) / Math.log1p(longest / 12)
    levels(
      rows,
      info?.ringing?.[m.id],
      (r) => height(r.duration),
      (r) => height(r.decay)
    )
  }
  live(plot, () => paint(null))
  activePlot(plot, m, paint)
  return row(
    'module-content',
    div(
      'display',
      row('touch-plots', plot, bars),
      row(
        'mode-controls touch-tools',
        choice(m, 'mode', { arrows: false }),
        label,
        picker.index,
        detail,
        tap(m, 'mode')
      )
    )
  )
}
