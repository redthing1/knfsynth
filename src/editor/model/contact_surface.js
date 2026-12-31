import { math } from '../../host/wasm/module.js'
import { contactPoint } from '../../knf/patch/catalog.js'
import { clamp } from './patch.js'

// A timed drawing borrows its spacing until the player places a ridge.
// Keep half a percent beyond each edge so the hand can cross it.
export const place = { ...contactPoint.place, min: 0.5, home: 50 }
const fit = (x) => clamp(x, place.min, place.max)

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
export function placeGroup(rows, target, width, x = positions(rows)) {
  const first = Math.min(...x)
  const span = Math.max(...x) - first
  const size = Math.min(width ?? span, place.max - place.min)
  const start = clamp(target ?? first, place.min, place.max - size)
  rows.forEach((p, i) => {
    const u = span ? (x[i] - first) / span : i / Math.max(1, rows.length - 1)
    p.place = fit(start + u * size)
  })
  return { start, shift: start - first }
}
