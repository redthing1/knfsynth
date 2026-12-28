import { contourModes, limits } from '../../knf/patch/catalog.js'
import { clamp } from './patch.js'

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

export const contour = { point, move, insert, remove, segment, nearestLoop }
