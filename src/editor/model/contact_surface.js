import { math } from '../../host/wasm/module.js'
import { contactPoint } from '../../knf/patch/catalog.js'
import { clamp } from './patch.js'

// A timed drawing borrows its spacing until the player places a ridge.
// Keep half a percent beyond each edge so the hand can cross it.
export const place = { ...contactPoint.place, min: 0.5, home: 50 }

export function positions(points) {
  const last = Math.max(...points.map((p) => p.at))
  return points.map((p) => math.ridgePosition(p, last))
}

// A change in row count can move the automatic right edge. Keep the
// resting surface still when adding or removing one contact.
export function anchor(points) {
  positions(points).forEach((x, i) => {
    points[i].place = x
  })
}

export function spaceRidges(points, indices) {
  const all = indices.length < 2 || indices.length === points.length
  const order = all ? Array.from(points.keys()) : [...indices]
  const x = positions(points)
  order.sort((i, j) => x[i] - x[j])
  const left = x[order[0]]
  const span = x[order.at(-1)] - left
  for (const [i, row] of order.entries()) {
    points[row].place =
      all || !span
        ? math.ridgePosition({ at: i }, order.length - 1)
        : left + (span * i) / (order.length - 1)
  }
}

export function freePlace(points) {
  const edges = [0, ...positions(points).sort((a, b) => a - b), 100]
  let gap = 0,
    x = 50
  for (let i = 1; i < edges.length; ++i) {
    const size = edges[i] - edges[i - 1]
    if (size > gap) {
      gap = size
      x = edges[i - 1] + gap * 0.5
    }
  }
  return x
}

// Move a whole set without piling up its outer contacts at the edges.
export function placeGroup(rows, target, { width, key = 'place', from: x = positions(rows) } = {}) {
  const { min, max } = key === 'place' ? place : contactPoint.at
  const first = Math.min(...x)
  const span = Math.max(...x) - first
  const size = clamp(width ?? span, 0, max - min)
  const start = clamp(target ?? first, min, max - size)
  rows.forEach((p, i) => {
    const u = span ? (x[i] - first) / span : i / Math.max(1, rows.length - 1)
    p[key] = clamp(start + u * size, min, max)
  })
  return { start, shift: start - first }
}
