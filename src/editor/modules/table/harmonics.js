import { menu } from '../../fabric/controls.js'
import { div, row, span, cmd, gap } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { canvas } from '../../fabric/plot.js'
import { symbol } from '../../fabric/symbols.js'
import { fmt } from '../../fabric/parameter.js'
import { amplitude, angle, binValue, brush, harmonicRange, levelAt } from '../../model/harmonics.js'
import { clamp } from '../../model/patch.js'
import { editor, harmonicSelection } from '../../workspace/context.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { tap } from '../../workspace/listening.js'
import { segments } from '../../workspace/controls.js'
import { live, refresh } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { drawBars, drawingNumber } from '../drawing.js'
import { grid, frameData, current } from './actions.js'
import { groupAction, groupButton, groupOutput } from './group.js'
import { columns, wave } from './harmonic_plot.js'
import { navigator, numberStrip, selectBand } from './harmonic_range.js'

const selected = (v, h) => h >= v.i && h <= v.last
const name = (v) => harmonicRange(v.i, v.last)
const paint = (m, v) => brush(frameData(m), current(m), v.radius)

export function harmonicView(m) {
  const { v, total } = harmonicSelection(m)
  const count = Math.min(total, v.size ?? 32)
  v.left = clamp(v.left ?? v.i - Math.floor(count / 2), 1, total - count + 1)
  if (v.radius == null || (Number.isFinite(v.radius) && v.radius >= frameData(m).length))
    v.radius = 0
  return { v, total, count }
}

function reach(m, v) {
  const n = frameData(m).length
  if (n === 1) return
  const scope = (r) => (r === 0 ? 'Frame' : r === Infinity ? 'Row' : '±' + r)
  const options = () =>
    [0, 1, 3, 7, Infinity]
      .filter((r) => r < n || r === Infinity)
      .map((r) => ({
        ...cmd(
          r === 0 ? 'This frame' : r === Infinity ? 'Whole row' : 'Taper ±' + r + ' frames',
          () => {
            v.radius = r
            refresh()
          }
        ),
        current: v.radius === r
      }))
  const label = live(span(), (n) => (n.textContent = scope(v.radius)))
  const select = menu('Apply edits to frames', options, label, 'key')
  select.append(symbol('down'))
  return select
}

function value(m, v, axis) {
  const multiple = () => v.last > v.i
  const label = live(
    span('harmonic-number'),
    (n) => (n.textContent = name(v) + (multiple() ? ' Δ' : ''))
  )
  const numeric = (group) =>
    live(
      div(
        '',
        drawingNumber(
          m,
          {
            name: (group ? 'Group ' : 'Harmonic ') + axis.name.toLowerCase(),
            min: axis.min,
            max: group ? -axis.min : axis.max,
            unit: axis.unit,
            digits: 1,
            home: group || axis === angle ? 0 : amplitude.min
          },
          () => (group ? 0 : binValue(wave(m), axis, v.i)),
          (drawing, x, edit, preview) => {
            if (group) edit.move(axis, v.i, v.last, x)
            else edit.draw(axis, v.i, x)
            edit.apply(frameData(m, drawing), preview)
          },
          () => paint(m, v)
        )
      ),
      (n) => (n.hidden = group !== multiple())
    )
  return row('harmonic-read', label, numeric(false), numeric(true))
}

function actions(plot, m, v, count) {
  onContext(plot, (_, point) => {
    if (point) {
      const box = plot.getBoundingClientRect()
      const h = v.left + clamp(Math.floor((count * (point.x - box.left)) / box.width), 0, count - 1)
      if (!selected(v, h)) selectBand(v, h)
    }
    const change = (label, axis, amount) =>
      cmd(label, () => {
        const edit = paint(m, v)
        edit.move(axis, v.i, v.last, amount)
        editor.session.reshape(m, (table) => edit.apply(frameData(m, table)))
      })
    return openCommands(
      plot,
      'Harmonics ' + name(v),
      [
        change('Silence', amplitude, amplitude.min),
        change('Lower 6 dB', amplitude, -6),
        change('Raise 6 dB', amplitude, 6),
        change('Flip phase', angle, 180),
        groupAction(m, v),
        cmd('Select visible', () => selectBand(v, v.left, v.left + count - 1))
      ],
      point
    )
  })
}

function stroke(m, v, axis, h) {
  const edit = paint(m, v)
  const finish = (table, preview) => edit.apply(frameData(m, table), preview)
  if (v.last > v.i)
    return {
      adjust(q, preview) {
        const amount = clamp(-q.travel('y').dy * (axis.max - axis.min), -180, 180)
        edit.move(axis, v.i, v.last, amount)
        editor.session.reshape(m, (table) => finish(table, preview))
        read('Harmonics ' + name(v), fmt(amount) + ' ' + axis.unit)
      }
    }
  return {
    ...axis,
    initial: binValue(edit.active, axis, h),
    deferred: edit.deferred,
    set: (_, i, value) => edit.draw(axis, v.left + i, value),
    finish
  }
}

export function harmonics(m, { v, count, total }) {
  const axis = v.mode === 'Level' ? amplitude : angle
  const modes = segments('Harmonic editor', ['Level', 'Phase'], v.mode, (mode) => {
    v.mode = mode
    editor.redraw.editors()
  })
  const inspect = (h) => {
    const s = wave(m)
    const level = levelAt(s, h)
    read(
      'Harmonic ' + h + playing.describe(h),
      level === amplitude.min ? 'Off' : fmt(level) + ' dB · ' + fmt(s.phase(h)) + '°'
    )
  }
  const plot = canvas(
    'Drag to draw · Shift for one bar · M to listen',
    'bank-bars harmonic-bars' + (axis === angle ? ' bipolar' : '')
  )
  const strip = numberStrip(v, count, inspect, grid(m).group)
  const pick = {
    at: (x) => v.left + Math.min(count - 1, Math.floor(x * count)),
    current: () => v.i,
    order: () => Array.from({ length: count }, (_, i) => v.left + i),
    select: (i) => selectBand(v, i),
    keepGroup() {
      const { i, last } = v
      if (i !== last) return () => selectBand(v, i, last)
    }
  }
  listenAcross(plot, m, 'harmonics', pick)
  listenAcross(strip, m, 'harmonics', pick)
  const playing = columns(plot, m, v, count, axis)
  actions(plot, m, v, count)
  drawBars(m, plot, {
    label: 'Draw harmonics',
    count,
    select(i) {
      const h = v.left + i
      if (!selected(v, h)) selectBand(v, h)
    },
    inspect: (i) => inspect(v.left + i),
    brush: (i) => stroke(m, v, axis, v.left + i)
  })
  return div(
    'harmonic-editor',
    row(
      'harmonic-tools',
      modes,
      value(m, v, axis),
      tap(m, 'harmonics'),
      groupButton(m, v),
      gap(),
      reach(m, v)
    ),
    plot,
    strip,
    navigator(v, count, total, () => wave(m), grid(m).group),
    groupOutput(m)
  )
}
