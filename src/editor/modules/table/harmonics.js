import { menu } from '../../fabric/controls.js'
import { div, row, span, cmd, gap } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { canvas } from '../../fabric/plot.js'
import { symbol } from '../../fabric/symbols.js'
import { fmt } from '../../fabric/parameter.js'
import { bandTools } from '../../model/harmonic_shape.js'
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

const gain = { name: 'Gain', min: amplitude.min, max: -amplitude.min, unit: 'dB' }
const hints = {
  Gain: 'Volume',
  Tilt: 'Dark ↓ · Bright ↑',
  Contrast: 'Detail ↓ · Peaks ↑',
  Blur: 'Fill gaps',
  Thin: 'Open gaps'
}

function toolMenu(v, count, tool) {
  const label = live(span(), (n) => (n.textContent = v.i === v.last ? 'Draw' : tool.name))
  const options = () => {
    const drawing = v.i === v.last
    const draw = () => {
      v.shape = gain.name
      selectBand(v, v.i)
      editor.redraw.editors()
    }
    return [
      { ...cmd('Draw', draw), hint: 'Individual bars', current: drawing },
      ...[gain, ...bandTools].map((t, i) => ({
        ...cmd(t.name, () => {
          v.shape = t.name
          if (drawing) selectBand(v, v.left, v.left + count - 1)
          editor.redraw.editors()
        }),
        heading:
          i === 0 &&
          span(
            'kf-caption',
            'Harmonics ' + (drawing ? harmonicRange(v.left, v.left + count - 1) : name(v))
          ),
        hint: hints[t.name],
        current: !drawing && tool === t
      }))
    ]
  }
  const select = menu(
    'Shape harmonics · Drag numbers to select',
    options,
    label,
    'key harmonic-tool'
  )
  select.append(symbol('down'))
  return select
}

function value(m, v, axis, count, gesture) {
  const multiple = () => v.last > v.i
  const label = live(
    span('harmonic-number'),
    (n) => (n.textContent = name(v) + (multiple() && axis === angle ? ' Δ' : ''))
  )
  function numeric(group) {
    const spec = group ? gesture.tool : axis
    const delta = () => (gesture.plot.hasAttribute('data-active') ? gesture.amount : 0)
    const number = drawingNumber(
      m,
      {
        name: (group ? 'Group ' : 'Harmonic ') + spec.name.toLowerCase(),
        min: spec.min,
        max: spec.max,
        unit: spec.unit,
        digits: 1,
        home: group || axis === angle ? 0 : amplitude.min
      },
      () => (group ? delta() : binValue(wave(m), axis, v.i)),
      (drawing, x, edit, preview) => {
        if (group) edit.move(spec, v.i, v.last, x)
        else edit.draw(axis, v.i, x)
        edit.apply(frameData(m, drawing), preview)
      },
      () => paint(m, v)
    )
    return live(div('', number), (n) => (n.hidden = group !== multiple()))
  }
  const tools = axis === amplitude && toolMenu(v, count, gesture.tool)
  return row('harmonic-read', tools, label, numeric(false), numeric(true))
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

function movement(q, tool) {
  const dy = -q.travel('y').dy
  const span = tool === angle ? 360 : tool.max
  const scale = tool.shape ? Math.max(84, q.h * 0.6) : q.h
  const value = (dy * span * q.h) / scale
  return clamp(tool.min === 0 ? Math.abs(value) : value, tool.min, tool.max)
}

function stroke(m, v, axis, h, gesture) {
  const { tool } = gesture
  gesture.amount = 0
  const edit = paint(m, v)
  const finish = (table, preview) => edit.apply(frameData(m, table), preview)
  if (v.last > v.i)
    return {
      adjust(q, preview) {
        gesture.amount = movement(q, tool)
        edit.move(tool, v.i, v.last, gesture.amount)
        editor.session.reshape(m, (table) => finish(table, preview))
        read(tool.name + ' ' + name(v), fmt(gesture.amount) + ' ' + tool.unit)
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
  const tool = axis === angle ? angle : (bandTools.find((t) => t.name === v.shape) ?? gain)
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
    'Drag numbers to select · Drag bars to edit · Shift for fine · M to listen',
    'bank-bars harmonic-bars' + (axis === angle ? ' bipolar' : '')
  )
  const gesture = { plot, tool, amount: 0 }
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
  const overview = navigator(v, count, total, () => wave(m), grid(m).group)
  overview.append(groupButton(m, v))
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
    brush: (i) => stroke(m, v, axis, v.left + i, gesture)
  })
  return div(
    'harmonic-editor',
    row(
      'harmonic-tools',
      modes,
      value(m, v, axis, count, gesture),
      tap(m, 'harmonics'),
      gap(),
      reach(m, v)
    ),
    plot,
    strip,
    overview,
    groupOutput(m)
  )
}
