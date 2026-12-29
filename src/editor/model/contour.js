import { contourModes, defs, limits, scansContour, drivenContour } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { clamp } from './patch.js'
import { noteName, quarter } from './timing.js'

const modes = Object.keys(contourModes)
const gap = 1e-5

function point(m, section, index) {
  const nodes = m.line[section]
  const end = index === nodes.length - 1
  const tied = section === 'held' && end && modes[m.mode] === 'loop'
  const level = tied ? m.line.held[m.line.loop].level : nodes[index].level
  const fixed = end || (section === 'held' && index === 0)
  const left = (nodes[index - 1]?.at ?? 0) + gap
  const right = (nodes[index + 1]?.at ?? 1) - gap

  return {
    section,
    index,
    tied,
    level,
    at: nodes[index].at,
    bend: nodes[index].bend ?? 0,
    min: fixed || right <= left ? nodes[index].at : left,
    max: fixed || right <= left ? nodes[index].at : right,
    canLoop: section === 'held' && !end,
    canRemove: !fixed
  }
}

function move(line, p, at, level) {
  const nodes = line[p.section]
  nodes[p.index].at = clamp(at, p.min, p.max)
  nodes[p.tied ? line.loop : p.index].level = clamp(level)
}

function insert(line, section, at, level) {
  const nodes = line[section]
  const i = nodes.findIndex((p) => p.at > at)
  if (i < 0 || nodes.length >= limits.frames) return
  if (at - (nodes[i - 1]?.at ?? 0) < gap || nodes[i].at - at < gap) return

  nodes.splice(i, 0, { at, level: clamp(level) })
  if (section === 'held' && line.loop >= i) line.loop++
}

function remove(line, p) {
  if (!p.canRemove) return
  line[p.section].splice(p.index, 1)
  if (p.section === 'held' && line.loop >= p.index) line.loop--
}

function segment(m, section, at) {
  const i = m.line[section].findIndex((p) => p.at >= at)
  return point(m, section, Math.max(section === 'held' ? 1 : 0, i))
}

function nearestLoop(line, at) {
  let nearest = 0
  for (let i = 1; i < line.held.length - 1; i++) {
    if (Math.abs(at - line.held[i].at) < Math.abs(at - line.held[nearest].at)) nearest = i
  }
  return nearest
}

const loops = (m) => modes[m.mode] === 'loop' || modes[m.mode] === 'bounce'
const passes = (m) => (modes[m.mode] === 'bounce' ? 2 : 1)
const loopStart = (m) => m.line.held[m.line.loop].at * m.time
const loopLength = (m) => (m.time - loopStart(m)) * passes(m)

// travel stretches the whole gesture. changing just the repeating
// section leaves every point through the loop entrance in place.
function retime(m, length) {
  const start = loopStart(m)
  const width = length / passes(m)
  const time = start + width
  const { min, max } = defs.contour.time
  if (!(length > 0 && time >= min && time <= max)) return

  const ratio = width / (m.time - start)
  const held = m.line.held
  const points = held.map(({ at }, i) => {
    if (i === held.length - 1) return 1
    const before = at * m.time
    return (i <= m.line.loop ? before : start + ratio * (before - start)) / time
  })
  if (points.every((at, i) => i === 0 || at > points[i - 1])) return { points, time }
}

// a triplet length divides into thirds. keep enough room to drag
// between the guides even when a whole phrase spans the drawing.
function grid(m) {
  if (scansContour(m) || !m.sync || !(m.time > 0)) return 0
  const beats = m.time / quarter
  let step = noteName(m.time)?.endsWith('T') ? 1 / 3 : 1 / 4
  while (beats / step > 16) step *= 2
  while (beats / step < 4) step /= 2
  return step / beats
}

function snap(m, at, pixels) {
  const step = grid(m)
  if (!step) return at
  const nearest = Math.round(at / step) * step
  return Math.abs(at - nearest) * pixels <= 3 ? nearest : at
}

// keep a short release editable even for a long travel. the time view
// shows both sections on the actual clock.
const releases = (m) => !m.lift && !drivenContour(m)
const heldWidth = (m) => (releases(m) ? 0.69 : 1)
const sections = (m) => (releases(m) ? ['held', 'release'] : ['held'])
const width = (m, section) => (section === 'held' ? heldWidth(m) : 1 - heldWidth(m))
const x = (m, p) => (p.section === 'held' ? 0 : heldWidth(m)) + p.at * width(m, p.section)

// visit the knots exactly, even if two are only a fraction of a pixel apart.
function trace(m, visit) {
  math.traceContour(m, (sample) => {
    let left = 0
    visit(0, m.line.held[0].level, true)
    for (const section of sections(m)) {
      const held = section === 'held'
      const origin = held ? 0 : m.time
      const length = held ? m.time : m.r
      let from = 0
      for (let i = held ? 1 : 0; i < m.line[section].length; i++) {
        const p = point(m, section, i)
        const right = x(m, p)
        for (let k = 1; k < 36; k++) {
          const t = k / 36
          const at = from + (p.at - from) * t
          visit(left + (right - left) * t, sample(origin + length * at, m.time))
        }
        visit(right, p.level, true)
        from = p.at
        left = right
      }
    }
  })
}

export const contour = {
  loops,
  releases,
  heldWidth,
  sections,
  width,
  x,
  trace,
  point,
  move,
  insert,
  remove,
  segment,
  nearestLoop,
  loopStart,
  loopLength,
  retime,
  grid,
  snap
}
