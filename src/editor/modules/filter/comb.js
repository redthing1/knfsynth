import { math } from '../../../host/wasm/module.js'
import { defs, fields } from '../../../knf/patch/catalog.js'
import { plotAxis } from '../../fabric/adjustment.js'
import { Parameter } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { editor, param, part, soundingPitch } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { live, activePlot, plotChanges } from '../../workspace/live.js'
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
  const pitch = param(m, 'tune')
  const feedback = param(m, 'feedback')
  const spacing = param(m, 'ratio')
  const tap = param(m, 'tap')
  const loop = { handle: plot.handle(), cut: pitch, q: feedback, axis, m }
  const copy = { handle: plot.handle('Tap', 'node comb-tap') }
  const handles = plotHandles(plot, [loop, copy], (c) => {
    const main = c === loop
    const hz = pitch.value * (main ? 1 : spacing.value)
    return { x: axis.fraction(hz), y: 0.91 - 0.82 * (main ? feedback : tap).fraction() }
  })

  function hit(p) {
    const point = handles.closest(loop, p)
    const { x, y } = point.grip
    if (Math.hypot((x - p.x) * p.w, (y - p.y) * p.h) <= 12) return point
  }
  const inspect = probe(plot, {
    hit,
    text: (point) =>
      point === copy
        ? 'Tap · ' + spacing.format() + ' · ' + tap.format()
        : 'Pitch · ' + pitch.format() + ' · ' + feedback.format()
  })
  const paint = plotChanges(m, fields.comb, (model, rate, key) => {
    const tuning = math.filterPitches(model, key, rate)
    const grid = frequencyGrid(axis, combPoints(tuning, model, rate), rate, 416)
    const { curve } = math.filterStage(model, grid.hz, key, rate)
    draw(grid, curve)
    inspect(grid, curve)
    plot.text(label(axis, tuning))
  })

  const owner = part(m.id)
  live(plot, () => {
    handles.position()
    paint(null, soundingPitch(owner))
  })
  activePlot(plot, m, (info) => paint(info, soundingPitch(owner, info)))
  plotField(plot, m, (p) => (hit(p) === copy ? 'ratio' : 'tune'))
  return drag(
    plot,
    'Shape comb',
    (p) => {
      const point = hit(p)
      if (!point) return filterDrag(loop, p)
      const horizontal = point === loop ? pitch : spacing
      const span = Math.log(horizontal.max / horizontal.min) / Math.log(axis.max / axis.min)
      const move = plotAxis(horizontal, p.w, span * p.w)
      const level = plotAxis(point === loop ? feedback : tap, p.h, 0.82 * p.h)
      return ({ dx, dy, ev }) => {
        move(dx, ev.shiftKey)
        level(-dy, ev.shiftKey)
      }
    },
    (p, move) => move(p)
  )
}
