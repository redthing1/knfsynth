import { defs, readsBeat, referenceBpm, stepCells } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { beatPeriods } from './timing.js'
import { contour } from './contour.js'
import { clamp, copy } from './patch.js'

// Copy the visible heights. A negative depth can turn an ascending source
// into a descending phrase, and a second instrument has its own curve.
export function stepShape(m, scale) {
  const offsets = stepCells.slice(0, m.slots).map((key) => m[key])
  const { min, max } = defs[m.kind][stepCells[0]]
  const read = scale?.read ?? ((v) => (200 * (v - min)) / (max - min) - 100)
  return {
    name: m.name,
    heights: offsets.map((v) => clamp(read(v), -100, 100)),
    pitches: scale?.semitones && offsets.map(scale.semitones)
  }
}

export function fitShape(kind, { heights }, scale) {
  const values = { slots: heights.length }
  for (const [i, y] of heights.entries()) {
    const key = stepCells[i]
    const { min, max } = defs[kind][key]
    const raw = scale
      ? scale.write(clamp(scale.snap(y), -100, 100))
      : min + ((max - min) * (y + 100)) / 200
    values[key] = clamp(raw, min, max)
  }
  return values
}

// Measure in divisions. An odd number of swung steps can finish late.
export function stepEdge(row, i) {
  if (!readsBeat(row) || !row.swing) return i
  return math.clockTime(row, { step: i, offset: 0 }, referenceBpm) / math.stepTime(referenceBpm)
}

// Work on the repeating section, leaving a one-off attack and release in
// place. Bounce turns at the last step. Loop comes back to the first.
function pass(curve, row) {
  const { held, loop } = curve.line
  const first = contour.loops(curve) ? loop : 0
  const start = held[first].at
  const closed = contour.point(curve, 'held', held.length - 1).tied
  const last = closed ? row.slots : row.slots - 1
  const length = stepEdge(row, last)
  const at = (i) => (i === last ? 1 : start + ((1 - start) * stepEdge(row, i)) / length)
  return { first, closed, at }
}

function readCurve(curve, row, at) {
  return math.traceContour(curve, (sample) => ({
    name: curve.name,
    heights: Array.from({ length: row.slots }, (_, i) => {
      const time = at(i)
      return 200 * sample(time, time) - 100
    })
  }))
}

export function sampleCurve(curve, row) {
  const { at } = pass(curve, row)
  return readCurve(curve, row, (i) => at(i) * curve.time)
}

export function sampleCycle(curve, row) {
  const period = beatPeriods[row.division]
  return readCurve(curve, row, (i) => stepEdge(row, i) * period)
}

export function drawRow(curve, { source, shape }) {
  const { at, first, closed } = pass(curve, source)
  const levels = shape.heights.map((v) => (v + 100) / 200)
  if (closed) levels.push(levels[0])
  const line = copy(curve.line)
  line.held.length = first + 1
  line.held[first].level = levels[0]
  line.held.push({ at: 1, level: levels.at(-1) })
  for (let i = 1; i < levels.length - 1; i++) contour.insert(line, 'held', at(i), levels[i])
  // A full or very short loop might not have room for every step.
  if (line.held.length !== first + levels.length) return
  if (!contour.loops(curve))
    line.loop = contour.nearestLoop(line, curve.line.held[curve.line.loop].at)
  return line
}
