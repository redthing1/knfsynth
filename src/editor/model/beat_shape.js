import {
  contourModes,
  defs,
  hitClocks,
  readsBeat,
  songClock,
  songContour
} from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { contour } from './contour.js'
import { create } from './create.js'
import { copy, usesControls } from './patch.js'
import { choice } from './preview.js'
import { drawRow, fitShape, sampleCycle, stepEdge, stepShape } from './step_shape.js'
import { beatPeriods } from './timing.js'

const loop = Object.keys(contourModes).indexOf('loop')
const beat = hitClocks.steps.beat
const { min, max } = defs.steps.slots

function curveFrom(row) {
  // An odd swung row starts on the other half of the pair next time.
  const slots = row.swing && row.slots % 2 ? row.slots * 2 : row.slots
  const time = slots * beatPeriods[row.division]
  if (time > defs.contour.time.max) return
  const curve = create('contour', row.id, row.name, {
    on: row.on,
    color: row.color,
    mode: loop,
    clock: songClock,
    sync: 1,
    time
  })
  curve.line.loop = 0
  const values = stepShape(row).heights
  const heights = Array.from(
    { length: slots },
    (_, i) => values[math.shiftedStep(i % row.slots, row.slots, row.shift)]
  )
  curve.line = drawRow(curve, { source: { ...row, slots }, shape: { heights } })
  if (curve.line) return curve
}

function regular(curve, division) {
  const points = curve.line.held
  const count = points.length - 1
  const swing = Math.round(100 * (points[1].at * count - 1))
  const d = defs.steps.swing
  if (swing < d.min || swing > d.max || (swing && count % 2)) return
  const grid = { kind: 'steps', clock: beat, division, swing }
  if (points.some((p, i) => Math.abs(p.at * count - stepEdge(grid, i)) > 1e-5)) return

  // Fold a pair of odd turns back to one row unless either has been edited.
  const half = count / 2
  const doubled =
    swing &&
    half >= min &&
    half % 2 &&
    points.slice(0, half).every((p, i) => p.level === points[i + half].level)
  const slots = doubled ? half : count
  if (slots <= max) return { slots, division, swing }
}

// Preserve a regular drawing's pace. For freehand curves try sixteenths
// first, then the other divisions that fit a complete cycle.
function gridFor(curve) {
  const duration = contour.loopLength(curve)
  let fallback
  for (const [division, period] of beatPeriods.entries()) {
    const slots = Math.round(duration / period)
    if (slots < min || Math.abs(slots * period - duration) > 1e-5) continue
    if (slots <= max) fallback ??= { division, slots }
    if (curve.mode === loop && slots === curve.line.held.length - 1) {
      const grid = regular(curve, division)
      if (grid) return grid
    }
  }
  if (curve.line.held.length - 1 <= max) return fallback
}

function rowFrom(curve) {
  if (!curve.sync || !contour.loops(curve) || curve.line.loop) return
  const grid = gridFor(curve)
  if (!grid) return
  const row = create('steps', curve.id, curve.name, {
    on: curve.on,
    color: curve.color,
    clock: beat,
    ...grid
  })
  return Object.assign(row, fitShape('steps', sampleCycle(curve, row)))
}

export function beatShapeChoice(s, m) {
  const row = m.kind === 'steps' && readsBeat(m)
  if (!row && !songContour(m)) return
  // Outgoing routes travel with the shape. Keep a connected control on
  // its original module, even if it's currently inactive.
  if (m.triggerFrom || usesControls(s.p, new Set([m.id]))) return

  const replacement = row ? curveFrom(m) : rowFrom(m)
  if (!replacement) return
  const name = row ? 'Convert to Contour' : 'Convert to Steps · ' + replacement.slots
  const apply = (p) => {
    const index = p.mods.findIndex((item) => item.id === m.id)
    p.mods[index] = copy(replacement)
    return p.mods[index]
  }
  return { name, choice: choice(s, null, name, apply) }
}
