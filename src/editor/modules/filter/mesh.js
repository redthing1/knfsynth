import { math } from '../../../host/wasm/module.js'
import { defs, meshLines } from '../../../knf/patch/catalog.js'
import { plotAxis } from '../../fabric/adjustment.js'
import { div, row } from '../../fabric/elements.js'
import { resetGesture } from '../../fabric/input.js'
import { freq, Parameter } from '../../fabric/parameter.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { notes } from '../../model/notes.js'
import { param } from '../../workspace/context.js'
import { drag, number, plotField } from '../../workspace/controls.js'
import { tap } from '../../workspace/listening.js'
import { showParam } from '../../workspace/readout.js'
import { plotHandles } from '../handles.js'
import { frequencyGrid, probe, responsePlot } from './curve.js'
import { meshCompare, pickupDifference } from './mesh_compare.js'
import { pickupPlot } from './pickups.js'

// near a narrow peak the complex response is close to a pole plus
// a constant background. dividing its first difference by its second
// locates that pole between samples. sample the actual filter there.
function peakOffset(curve, at) {
  const x = curve[at + 2] - curve[at - 2]
  const y = curve[at + 3] - curve[at - 1]
  const u = curve[at + 2] + curve[at - 2] - 2 * curve[at]
  const v = curve[at + 3] + curve[at - 1] - 2 * curve[at + 1]
  return (x * u + y * v) / (u * u + v * v)
}

export function meshPoints({ lines }, model, rate, key) {
  // each line contributes one mode per round trip. beyond the first
  // few dozen, the response plot folds the dense teeth into a band.
  const step = 2 / lines.reduce((sum, hz) => sum + 1 / hz, 0)
  const points = lines.map((cutoff) => ({ cutoff, step }))
  if (model.mix === 0) return points

  const limit = Math.min(20000, rate / 2)
  if (model.coupling === 0) {
    for (const hz of new Set(lines)) {
      for (let odd = 3; odd * hz < limit; odd += 2 * Math.max(1, Math.floor(odd / 64)))
        points.push({ cutoff: hz * odd })
    }
    return points
  }

  const samplesPerMode = 16
  const width = step / samplesPerMode
  const count = Math.min(40 * samplesPerMode, Math.floor(limit / width))
  const hz = Array.from({ length: count + 1 }, (_, i) => i * width)
  const { curve } = math.filterStage(model, hz, key, rate)
  const power = (i) => curve[i] ** 2 + curve[i + 1] ** 2
  for (let i = 2; i < 2 * count; i += 2) {
    if (power(i) <= power(i - 2) || power(i) < power(i + 2)) continue
    const offset = peakOffset(curve, i)
    if (Math.abs(offset) <= 1) points.push({ cutoff: hz[i / 2] + offset * width })
  }
  return points
}

function meshFields(m) {
  return meshLines.map(({ name, pitch, pickup, tap: outlet }) => {
    const hear = tap(m, outlet, name)
    hear.title = 'Listen to ' + name + ' before its pickup level'
    return row(
      'mesh-line',
      hear,
      number(m, pitch, { arrows: false }),
      number(m, pickup, { arrows: false })
    )
  })
}

// the listen tap is a single pickup at unity, before level and Mix.
// keep all four delays in the calculation, including the silent ones.
function isolated(model, heard) {
  if (!heard) return model
  const solo = { ...model }
  for (const { pickup } of meshLines) solo[pickup] = pickup === heard.pickup ? 100 : 0
  return solo
}

const height = (line, value) => 0.86 - 0.72 * line.level.fraction(value)

export function meshBody(m) {
  const plot = canvas(
    'Pitch ↔ · Pickup ↕ · A transposes all four · Hold M to listen',
    'filter mesh-filter'
  )
  const axis = new Parameter(defs.filter.cut)
  const draw = responsePlot(plot)
  const difference = pickupDifference(plot)
  const guides = plot.trace('gate-line')
  const trails = plot.trace('control-travel')
  const lines = meshLines.map(({ name, pitch, pickup, tap: outlet }, index) => {
    const handle = plot.handle('', 'node filter-point')
    handle.element.textContent = name
    return {
      index,
      outlet,
      name,
      pickup,
      handle,
      control: param(m, pitch),
      level: param(m, pickup),
      played: plot.handle('', 'node played')
    }
  })
  const root = lines[0]
  const baseHz = (line) => root.control.value * (line === root ? 1 : line.control.value)
  const base = (line) => ({ x: axis.fraction(baseHz(line)), y: height(line) })
  const handles = plotHandles(plot, lines, base)
  const closest = (p) => handles.closest(root, p)
  const inspect = probe(plot, m, {
    pitches: () => lines.map((line) => line.control),
    handle: {
      hit(p) {
        const line = closest(p)
        const { x, y } = line.grip
        if (Math.hypot((x - p.x) * p.w, (y - p.y) * p.h) < 12) return line
      },
      text(line) {
        const hz = baseHz(line)
        const played = Math.abs(hz - line.hz) > 0.1 ? ' → ' + freq(line.hz) : ''
        return (
          line.name +
          ' · ' +
          notes.format(hz) +
          ' · ' +
          freq(hz) +
          played +
          ' · ' +
          line.level.format()
        )
      }
    }
  })

  const { compare } = pickupPlot(
    plot,
    m,
    handles,
    lines,
    (values, rate, key, heard, choice) => {
      const omit = choice?.pickup && choice
      const model = isolated(values, heard)
      const tuning = math.filterPitches(model, key, rate)
      const points = meshPoints(tuning, model, rate, key)
      const other = omit && { ...model, [omit.pickup]: 0 }
      // A cancelled mode can appear when a pickup is removed.
      if (other) points.push(...meshPoints(tuning, other, rate, key))
      const grid = frequencyGrid(axis, points, rate, 416)
      const { curve } = math.filterStage(model, grid.hz, key, rate)
      difference(grid, curve, omit, other && math.filterStage(other, grid.hz, key, rate).curve)
      let marks = '',
        travel = ''
      for (const [i, line] of lines.entries()) {
        const { x, y } = base(line)
        line.hz = tuning.lines[i]
        const at = axis.fraction(line.hz)
        const up = height(line, values[line.pickup])
        const point = line.handle.element
        point.classList.toggle('off', !values[line.pickup] && heard !== line)
        point.classList.toggle('omitted', omit?.pickup === line.pickup)
        marks += plotPoint(at, 1, true) + plotPoint(at, up, false)
        line.played(at, up)
        line.played.element.hidden = Math.abs(at - x) < 0.009 && Math.abs(up - y) < 0.04
        if (!line.played.element.hidden) travel += plotPoint(x, y, true) + plotPoint(at, up, false)
      }
      guides(marks)
      trails(travel)
      draw(grid, curve)
      inspect(grid, curve)
    },
    18
  )
  plotField(plot, m, (p) => closest(p).control.key)
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  drag(
    plot,
    'Shape mesh',
    (p) => {
      const line = closest(p)
      inspect.hold(line)
      const { control, level } = line
      const span = Math.log(control.max / control.min) / Math.log(axis.max / axis.min)
      const move = plotAxis(control, p.w, span * p.w)
      const pickup = plotAxis(level, p.h, 0.72 * p.h)
      return (q) => {
        move(q.dx, q.ev.shiftKey)
        pickup(-q.dy, q.ev.shiftKey)
        showParam(Math.abs(q.dx * p.w) > Math.abs(q.dy * p.h) ? control : level)
      }
    },
    (p, move) => move(p),
    () => {
      inspect.hold()
      handles.position(18)
    }
  )
  const fields = div('parameters', meshCompare(m, compare), ...meshFields(m))
  return row('module-content mesh-editor', div('display', plot), fields)
}
