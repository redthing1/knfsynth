import { math } from '../../../host/wasm/module.js'
import { defs, fields } from '../../../knf/patch/catalog.js'
import { plotAxis } from '../../fabric/adjustment.js'
import { resetGesture } from '../../fabric/input.js'
import { freq, Parameter } from '../../fabric/parameter.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { param, part, soundingPitch } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { live, activePlot, plotChanges } from '../../workspace/live.js'
import { showParam } from '../../workspace/readout.js'
import { plotHandles } from '../handles.js'
import { filterDrag, frequencyGrid, probe, responsePlot, ringing } from './curve.js'

export function combPoints(tuning, model, rate, key) {
  const points = [tuning]
  if (model.feedback) {
    const grid = math.combGrid(model, key, rate)
    const first = model.feedback < 0 ? 1 : 2
    for (let i = 1; i < grid.length; i++) {
      const point = { cutoff: grid[i], step: tuning.cutoff }
      // the first few phase crossings are always consecutive. offer the
      // next four resonances as handles, skipping the valleys between them.
      if (i > first && i <= first + 8 && (i - first) % 2 === 0) point.order = i / first
      points.push(point)
    }
  }
  if (model.tap) {
    const grid = math.combGrid(model, key, rate, true)
    for (let i = 1; i < grid.length; i++) points.push({ cutoff: grid[i], step: tuning.second })
  }
  return points
}

function overtones(plot, axis, stretch) {
  const shift = plot.trace('comb-shift')
  const ticks = plot.trace('comb-teeth')
  let teeth = []
  function paint(points, root) {
    teeth = []
    let marks = '',
      travel = ''
    for (const { order, cutoff } of points) {
      if (!order || cutoff < axis.min) continue
      const x = axis.fraction(cutoff)
      const start = axis.fraction(order * root)
      const u = (360 * x).toFixed(2)
      marks += 'M' + u + ' 91V99'
      if (x - start > 0.004) travel += 'M' + (360 * start).toFixed(2) + ' 96H' + u
      teeth.push({ x, cutoff, across: stretch })
    }
    shift(travel)
    ticks(marks)
  }

  function hit(p) {
    if ((1 - p.y) * p.h > 10) return
    let distance = 7,
      closest
    for (const tooth of teeth) {
      const dx = Math.abs(p.x - tooth.x) * p.w
      if (dx < distance) {
        closest = tooth
        distance = dx
      }
    }
    return closest
  }
  return { paint, hit }
}

export function comb(m) {
  const plot = canvas(
    'Pitch ↔ · Feedback ↕ · Square for tap · Drag ticks to stretch',
    'filter comb-filter'
  )
  const axis = new Parameter(defs.filter.cut)
  const label = ringing(plot)
  const draw = responsePlot(plot)
  const motion = plot.trace('control-travel')
  const owner = part(m.id)

  function grip(x, y, style) {
    return {
      handle: plot.handle('', style),
      actual: plot.handle('', style + ' played'),
      across: param(m, x),
      up: param(m, y)
    }
  }
  const loop = grip('tune', 'feedback', 'node')
  const tap = grip('ratio', 'tap', 'node comb-tap')
  const stretch = param(m, 'stretch')
  const teeth = overtones(plot, axis, stretch)
  const controls = [loop, tap]
  const height = (control, level) => 0.91 - 0.82 * control.up.fraction(level)
  const baseHz = (control) => loop.across.value * (control === loop ? 1 : tap.across.value)
  const handles = plotHandles(plot, controls, (control) => ({
    x: axis.fraction(baseHz(control)),
    y: height(control)
  }))

  function hit(p) {
    const point = handles.closest(loop, p)
    const { x, y } = point.grip
    if (Math.hypot((x - p.x) * p.w, (y - p.y) * p.h) <= 12) return point
    return teeth.hit(p)
  }
  const inspect = probe(plot, m, {
    pitches: () => [loop.across, tap.across],
    handle: {
      hit,
      text: ({ across, up, cutoff }) =>
        across === stretch
          ? 'Stretch ↔ · ' + freq(cutoff)
          : across.name + ' ↔ ' + across.format() + ' · ' + up.name + ' ↕ ' + up.format()
    }
  })
  const paint = plotChanges(m, fields.comb, (model, rate, key) => {
    const tuning = math.filterPitches(model, key, rate)
    const points = combPoints(tuning, model, rate, key)
    const grid = frequencyGrid(axis, points, rate, 416)
    const { curve } = math.filterStage(model, grid.hz, key, rate)
    draw(grid, curve)
    teeth.paint(points, tuning.ring)
    inspect(grid, curve)
    plot.text(label(axis, tuning))

    // leave each grip at its editable value while the note and modulation move.
    let trails = ''
    for (const control of controls) {
      const x = axis.fraction(control === loop ? tuning.cutoff : tuning.second)
      const y = height(control, model[control.up.key])
      const base = axis.fraction(baseHz(control))
      control.actual(x, y)
      const still = Math.abs(x - base) < 0.009 && Math.abs(y - height(control)) < 0.04
      control.actual.element.hidden = still
      if (!still) trails += plotPoint(base, height(control), true) + plotPoint(x, y, false)
    }
    motion(trails)
  })

  let playing
  live(plot, () => {
    handles.position()
    paint(playing, soundingPitch(owner, playing))
  })
  activePlot(plot, m, (info) => {
    playing = info
    paint(info, soundingPitch(owner, info))
  })
  plotField(plot, m, (p) => (hit(p) || loop).across.key)
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return drag(
    plot,
    'Shape comb',
    (p) => {
      const target = hit(p)
      if (!target) return filterDrag({ m, cut: loop.across, q: loop.up, axis }, p)
      const { across, up } = target
      if (across === stretch) {
        const move = plotAxis(stretch, p.w, Math.max(108, 0.38 * p.w))
        return ({ dx, ev }) => {
          move(dx, ev.shiftKey)
          showParam(stretch)
        }
      }
      const span = Math.log(across.max / across.min) / Math.log(axis.max / axis.min)
      const move = plotAxis(across, p.w, span * p.w)
      const level = plotAxis(up, p.h, 0.82 * p.h)
      return ({ dx, dy, ev }) => {
        move(dx, ev.shiftKey)
        level(-dy, ev.shiftKey)
        showParam(Math.abs(dx * p.w) > Math.abs(dy * p.h) ? across : up)
      }
    },
    (p, move) => move(p),
    () => handles.position()
  )
}
