import { math } from '../../../host/wasm/module.js'
import { defs, effectTaps } from '../../../knf/patch/catalog.js'
import { plotAxis } from '../../fabric/adjustment.js'
import { resetGesture } from '../../fabric/input.js'
import { Parameter } from '../../fabric/parameter.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { param } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { showParam } from '../../workspace/readout.js'
import { plotHandles } from '../handles.js'
import { filterDrag, frequencyGrid, probe, responsePlot } from './curve.js'
import { pitchLabel } from './pitch.js'
import { loopTeeth } from './teeth.js'
import { pickupPlot } from './pickups.js'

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

export function comb(m) {
  const plot = canvas(
    '1 tunes the ring · Higher numbers stretch ↔ and damp ↕ · Square adds tap',
    'filter comb-filter'
  )
  const axis = new Parameter(defs.filter.cut)
  const label = pitchLabel(plot)
  const draw = responsePlot(plot)
  const motion = plot.trace('control-travel')
  const [wet, beforeTap] = effectTaps.comb

  function grip(index, outlet, x, y, style) {
    return {
      index,
      outlet,
      handle: plot.handle('', style),
      actual: plot.handle('', style + ' played'),
      across: param(m, x),
      up: param(m, y)
    }
  }
  const loop = grip(0, beforeTap, 'tune', 'feedback', 'node')
  const tap = grip(1, wet, 'ratio', 'tap', 'node comb-tap')
  const controls = [loop, tap]
  const teeth = loopTeeth(plot, m, axis, controls)
  const height = (control, level) => 0.91 - 0.82 * control.up.fraction(level)
  const baseHz = (control) => loop.across.value * (control === loop ? 1 : tap.across.value)
  const handles = plotHandles(plot, controls, (control) => ({
    x: axis.fraction(baseHz(control)),
    y: height(control)
  }))

  function hit(p) {
    const tooth = teeth.hit(p)
    const point = handles.closest(loop, p)
    const { x, y } = point.grip
    const distance = Math.hypot((x - p.x) * p.w, (y - p.y) * p.h)
    if (distance <= 12 && (!tooth || distance < 8)) return point
    return tooth
  }
  const inspect = probe(plot, m, {
    pitches: () => [loop.across, tap.across],
    handle: {
      hit,
      text: (point) =>
        point.order
          ? teeth.text(point)
          : point.across.name +
            ' ↔ ' +
            point.across.format() +
            ' · ' +
            point.up.name +
            ' ↕ ' +
            point.up.format()
    }
  })
  const { holdPitch } = pickupPlot(plot, m, handles, controls, (values, rate, key, heard) => {
    const model = heard === loop ? { ...values, tap: 0 } : values
    const tuning = math.filterPitches(model, key, rate)
    const points = combPoints(tuning, model, rate, key)
    const grid = frequencyGrid(axis, points, rate, 416)
    const { curve } = math.filterStage(model, grid.hz, key, rate)
    draw(grid, curve)
    teeth.paint(points, model.feedback && tuning.ring)
    inspect(grid, curve)
    // The ring is an octave below the delay pitch for a reversed loop.
    label(axis, { ...tuning, cutoff: tuning.ring || tuning.cutoff }, m)

    // leave each grip at its editable value while the note and modulation move.
    let trails = ''
    for (const control of controls) {
      const x = axis.fraction(control === loop ? tuning.cutoff : tuning.second)
      const y = height(control, values[control.up.key])
      const base = axis.fraction(baseHz(control))
      control.actual(x, y)
      const still = Math.abs(x - base) < 0.009 && Math.abs(y - height(control)) < 0.04
      control.actual.element.hidden = still
      if (!still) trails += plotPoint(base, height(control), true) + plotPoint(x, y, false)
    }
    motion(trails)
  })

  plotField(plot, m, (p) => (hit(p) || loop).across.key)
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return drag(
    plot,
    'Shape comb',
    (p) => {
      const target = hit(p)
      if (!target) return filterDrag({ m, cut: loop.across, q: loop.up, axis }, p)
      inspect.hold(target)
      if (target.order) {
        holdPitch(true)
        return teeth.grab(target, p)
      }
      const { across, up } = target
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
    () => {
      inspect.hold()
      handles.position()
      holdPitch(false)
    }
  )
}
