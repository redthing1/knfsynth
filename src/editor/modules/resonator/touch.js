import { limits } from '../../../knf/patch/catalog.js'
import { math } from '../../../host/wasm/module.js'
import { cmd, div, mark, row, span } from '../../fabric/elements.js'
import { resetGesture } from '../../fabric/input.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { freq, ms } from '../../fabric/parameter.js'
import { canvas, plotPoint, svg } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { contactNodes } from '../../model/resonator.js'
import { param } from '../../workspace/context.js'
import { choice, drag, plotField } from '../../workspace/controls.js'
import { tap } from '../../workspace/listening.js'
import { activePlot, live } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { modePicker } from './selection.js'
import { measure } from './modes.js'

const caption = ['Along string', 'Along plate', 'Centre → Rim', 'Around rim']
const across = (x) => 0.025 + 0.95 * x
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
      return { at: (x - 0.025) / 0.95, amount: (0.91 - y) / 0.82 }
    },
    (q, start) => {
      const { dx, dy, fine } = q.travel()
      const position = clamp(start.at + dx / 0.95)
      const snap =
        fine || (start.relative && !dx)
          ? undefined
          : [0, ...nodes, 1].find((v) => Math.abs(v - position) * q.w * 0.95 < 4)
      spot.set(100 * (snap ?? position))
      press.set(100 * clamp(start.amount - dy / 0.82))
      read('Point ' + spot.format(), 'Press ' + press.format())
    }
  )
  return paint
}

function decayBars(plot, picker) {
  const width = 360 / limits.modes
  const bars = Array.from({ length: limits.modes }, (_, i) => {
    const left = (i + 0.1) * width
    const bar = svg('rect', { x: left, width: width * 0.8, class: 'column' })
    plot.svg.append(bar)
    return bar
  })
  const rest = plot.trace('bar-end')
  const liveLevel = plot.trace('touch-energy')
  drag(
    plot,
    null,
    () => true,
    (q) => picker.choose(picker.at(q.x))
  )
  let heard
  plot.addEventListener('pointermove', (e) => {
    if (!heard || e.buttons) return
    const i = picker.at(e.offsetX / plot.clientWidth)
    const mode = heard[i]
    read('#' + (i + 1) + ' · ' + freq(mode.frequency), ms(mode.decay) + ' → ' + ms(mode.duration))
  })
  function paint(rows, power) {
    heard = rows
    const longest = Math.max(...rows.map((r) => r.decay))
    const tick = (i, level) =>
      'M' + (i + 0.1) * width + ' ' + (95 - 90 * level).toFixed(2) + 'h' + width * 0.8
    const height = (t) => Math.log1p(t / 12) / Math.log1p(longest / 12)
    let outline = '',
      active = ''
    for (const [i, b] of bars.entries()) {
      const r = rows[i]
      const h = (90 * height(r.duration)).toFixed(2)
      if (b.getAttribute('height') !== h) {
        b.setAttribute('y', 95 - Number(h))
        b.setAttribute('height', h)
      }
      b.classList.toggle('silenced', !r.level)
      b.classList.toggle('upper', i === picker.view.i)
      outline += tick(i, height(r.decay))
      const energy = power?.[i]
      if (energy > 1e-8) active += tick(i, clamp(1 + Math.log10(energy) / 8))
    }
    rest(outline)
    liveLevel(active)
  }
  return paint
}

export function touch(m) {
  const plot = canvas('Point ↔ · Press ↕ · Shift for fine movement', 'touch-map')
  const bars = canvas('Ring time · Choose a mode · M to listen', 'touch-bars')
  const picker = modePicker(m, bars)
  const label = span('touch-caption')
  const detail = span('touch-detail')
  const map = contactMap(m, plot, picker, label)
  const levels = decayBars(bars, picker)
  function paint(info) {
    const { model, rows } = measure(m, info)
    const ring = rows[picker.view.i]
    const time = ms(ring.duration)
    const f = freq(ring.frequency)
    const text = f + ' · ' + time
    if (detail.textContent !== text) detail.textContent = text
    const hint = f + ' · ' + ms(ring.decay) + ' → ' + time
    if (detail.title !== hint) mark(detail, hint)
    map(model)
    levels(rows, info?.ringing?.[m.id])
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
