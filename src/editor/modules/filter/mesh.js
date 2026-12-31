import { math } from '../../../host/wasm/module.js'
import { defs, fields } from '../../../knf/patch/catalog.js'
import { plotAxis } from '../../fabric/adjustment.js'
import { resetGesture } from '../../fabric/input.js'
import { freq, Parameter } from '../../fabric/parameter.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { notes } from '../../model/notes.js'
import { param, part, soundingPitch } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { live, activePlot, plotChanges } from '../../workspace/live.js'
import { showParam } from '../../workspace/readout.js'
import { plotHandles } from '../handles.js'
import { frequencyGrid, probe, responsePlot } from './curve.js'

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

export function mesh(m) {
  const plot = canvas('Drag A to transpose · B, C, D to tune each line', 'filter mesh-filter')
  const axis = new Parameter(defs.filter.cut)
  const owner = part(m.id)
  const draw = responsePlot(plot)
  const guides = plot.trace('gate-line')
  const trails = plot.trace('control-travel')
  const lines = ['tune', 'ratioB', 'ratioC', 'ratioD'].map((key, i) => {
    const name = 'ABCD'[i]
    const handle = plot.handle('', 'node filter-point')
    handle.element.textContent = name
    return { name, handle, control: param(m, key), played: plot.handle('', 'node played') }
  })
  const root = lines[0]
  const baseHz = (line) => root.control.value * (line === root ? 1 : line.control.value)
  const base = (line) => ({ x: axis.fraction(baseHz(line)), y: 0.86 })
  const handles = plotHandles(plot, lines, base)
  const closest = (p) => handles.closest(root, p)
  const inspect = probe(plot, m, {
    hit(p) {
      const line = closest(p)
      const { x, y } = line.grip
      if (Math.hypot((x - p.x) * p.w, (y - p.y) * p.h) < 12) return line
    },
    text(line) {
      const hz = baseHz(line)
      const played = Math.abs(hz - line.hz) > 0.1 ? ' → ' + freq(line.hz) : ''
      return line.name + ' · ' + notes.format(hz) + ' · ' + freq(hz) + played
    }
  })

  const paint = plotChanges(m, fields.mesh, (model, rate, key) => {
    const tuning = math.filterPitches(model, key, rate)
    const grid = frequencyGrid(axis, meshPoints(tuning, model, rate, key), rate, 416)
    const { curve } = math.filterStage(model, grid.hz, key, rate)
    let marks = '',
      travel = ''
    for (const [i, line] of lines.entries()) {
      const { x, y } = base(line)
      line.hz = tuning.lines[i]
      const at = axis.fraction(line.hz)
      marks += plotPoint(at, 0, true) + plotPoint(at, y, false)
      line.played(at, y)
      line.played.element.hidden = Math.abs(at - x) < 0.009
      if (!line.played.element.hidden) travel += plotPoint(x, y, true) + plotPoint(at, y, false)
    }
    guides(marks)
    trails(travel)
    draw(grid, curve)
    inspect(grid, curve)
  })

  let playing
  live(plot, () => {
    handles.position(18)
    paint(playing, soundingPitch(owner, playing))
  })
  activePlot(plot, m, (info) => {
    playing = info
    paint(info, soundingPitch(owner, info))
  })
  plotField(plot, m, (p) => closest(p).control.key)
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return drag(
    plot,
    'Tune mesh',
    (p) => {
      const { control } = closest(p)
      const span = Math.log(control.max / control.min) / Math.log(axis.max / axis.min)
      const move = plotAxis(control, p.w, span * p.w)
      return (q) => {
        move(q.dx, q.ev.shiftKey)
        showParam(control)
      }
    },
    (p, move) => move(p),
    () => handles.position(18)
  )
}
