import { math } from '../../../host/wasm/module.js'
import { defs, fields } from '../../../knf/patch/catalog.js'
import { plotAxis } from '../../fabric/adjustment.js'
import { resetGesture } from '../../fabric/input.js'
import { Parameter } from '../../fabric/parameter.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { param, part, soundingPitch } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { live, activePlot, plotChanges } from '../../workspace/live.js'
import { showParam } from '../../workspace/readout.js'
import { plotHandles } from '../handles.js'
import { filterDrag, frequencyGrid, probe, responsePlot, ringing } from './curve.js'

// sample both sides of the first teeth. farther up the scale a single
// pixel spans several teeth, so carry a representative crest and trough.
export function combPoints(tuning, model, rate) {
  const points = [tuning]
  const limit = Math.min(20000, rate / 2)
  const intervals = new Set()
  if (model.feedback) intervals.add(tuning.cutoff)
  if (model.tap) intervals.add(tuning.second)
  for (const step of intervals) {
    for (let i = 0; i * step < limit; i += Math.max(1, Math.floor(i / 32))) {
      for (const part of [0, 0.5]) {
        const cutoff = (i + part) * step
        if (cutoff > 0 && cutoff < limit) points.push({ cutoff, step })
      }
    }
  }
  return points
}

export function comb(m) {
  const plot = canvas(
    'Pitch ↔ · Feedback ↕ · Square for spacing and tap level',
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
  }
  const inspect = probe(plot, m, {
    pitches: () => [loop.across, tap.across],
    handle: {
      hit,
      text: ({ across, up }) =>
        across.name + ' ↔ ' + across.format() + ' · ' + up.name + ' ↕ ' + up.format()
    }
  })
  const paint = plotChanges(m, fields.comb, (model, rate, key) => {
    const tuning = math.filterPitches(model, key, rate)
    const grid = frequencyGrid(axis, combPoints(tuning, model, rate), rate, 416)
    const { curve } = math.filterStage(model, grid.hz, key, rate)
    draw(grid, curve)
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
