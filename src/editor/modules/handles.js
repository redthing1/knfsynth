import { plotPoint } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'

const spacing = 20

// stay on this x coordinate if possible. a blocked grip can sit at the edge of
// any neighbour, favouring its previous side when the resonances cross.
function column(x, y, height, placed, previous) {
  const edges = [clamp(y, 8, height - 8)]
  for (const p of placed) {
    const dx = x - p.x
    if (Math.abs(dx) >= spacing) continue
    const dy = Math.sqrt(spacing ** 2 - dx ** 2)
    edges.push(p.y + dy, p.y - dy)
  }
  let best,
    distance = Infinity
  for (const at of edges) {
    if (at < 8 || at > height - 8 || Math.abs(at - previous) >= distance) continue
    if (placed.some((p) => Math.hypot(p.x - x, p.y - at) < spacing - 0.001)) continue
    if (at === y) return { x, y }
    best = { x, y: at }
    distance = Math.abs(at - previous)
  }
  return best
}

function handleOffsets(points, w, h, previous = []) {
  const placed = []
  return points.map((point, i) => {
    if (!w || h < 16) return { x: 0, y: 0 }
    const x = w * point.x,
      y = h * point.y
    const at = (left) => column(left, y, h, placed, y + h * (previous[i]?.y || 0))
    let grip = at(x)
    // a tall stack can exhaust the column in a small window.
    for (let d = spacing; !grip && d <= w; d += spacing) {
      if (x + d <= w) grip = at(x + d)
      if (!grip && x >= d) grip = at(x - d)
    }
    grip ??= { x, y }
    placed.push(grip)
    return { x: (grip.x - x) / w, y: (grip.y - y) / h }
  })
}

function filterPosition({ cut, q }) {
  return { x: cut.fraction(), y: 0.91 - 0.82 * q.fraction() }
}

export function plotHandles(plot, controls, positionOf = filterPosition) {
  const pins = plot.trace('filter-pins')
  let offsets

  function position() {
    const points = controls.map(positionOf)
    // keep the grabbed number under the pointer, even when it crosses another.
    if (offsets?.length !== controls.length || !plot.hasAttribute('data-active'))
      offsets = handleOffsets(points, plot.clientWidth, plot.clientHeight, offsets)

    let stems = ''
    for (const [i, c] of controls.entries()) {
      const p = points[i],
        d = offsets[i]
      const x = clamp(p.x + d.x),
        y = clamp(p.y + d.y)
      c.grip = { x, y }
      if (d.x || d.y) stems += plotPoint(p.x, p.y, true) + plotPoint(x, y, false)
      c.handle(x, y)
    }
    pins(stems)
  }

  function closest(current, { x, y, w, h }) {
    if (!offsets) position()
    const distance = (c) => Math.hypot((x - c.grip.x) * w, (y - c.grip.y) * h)
    for (const c of controls) if (distance(c) < distance(current)) current = c
    return current
  }
  function hide() {
    pins('')
    for (const c of controls) c.handle.element.hidden = true
  }
  return { position, closest, hide }
}
