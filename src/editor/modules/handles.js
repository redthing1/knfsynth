import { plotPoint } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { listenAcross } from '../workspace/listen_path.js'

// keep the centre of a grip inside the hit area even at an axis limit.
const inset = (width) => (width ? width / 2 : 6)

// a dot prefers its own column. a wider label can slide a few pixels
// to the side if that keeps it closer to the value it describes.
function grip(x, y, w, h, placed, previous, width) {
  const radius = inset(width)
  const left = clamp(x, radius, w - radius)
  const xs = [left]
  for (const p of placed) xs.push(p.x + (width || 20), p.x - (width || 20))
  const last = y + h * (previous?.y || 0)
  let best,
    distance = Infinity
  for (const a of xs) {
    if (a < radius || a > w - radius) continue
    const blocked = []
    const ys = [clamp(y, 8, h - 8)]
    for (const p of placed) {
      const dx = Math.abs(a - p.x)
      if (dx >= (width || 20)) continue
      const dy = width ? 18 : Math.sqrt(400 - dx ** 2)
      blocked.push({ top: p.y - dy, bottom: p.y + dy })
      ys.push(p.y - dy, p.y + dy)
    }
    for (const b of ys) {
      if (b < 8 || b > h - 8) continue
      if (blocked.some(({ top, bottom }) => b > top + 0.001 && b < bottom - 0.001)) continue
      if (a === left && b === y) return { x: left, y }
      const cost = Math.abs(b - (width ? y : last)) + 1.4 * Math.abs(a - x)
      if (cost >= distance) continue
      best = { x: a, y: b }
      distance = cost
    }
    if (best && !width) break
  }
  return best ?? { x, y }
}

function handleOffsets(points, w, h, previous = [], labelWidth) {
  const placed = []
  return points.map((point, i) => {
    if (!w || h < 16) return { x: 0, y: 0 }
    const x = w * point.x,
      y = h * point.y
    const at = grip(x, y, w, h, placed, previous[i], labelWidth)
    placed.push(at)
    return { x: (at.x - x) / w, y: (at.y - y) / h }
  })
}

function filterPosition({ cut, q, axis = cut }) {
  return { x: axis.fraction(cut.value), y: 0.91 - 0.82 * q.fraction() }
}

export function plotHandles(plot, controls, positionOf = filterPosition) {
  const pins = plot.trace('filter-pins')
  let offsets

  function position(labelWidth) {
    const points = controls.map(positionOf)
    const w = plot.clientWidth
    const edge = w ? Math.min(0.5, inset(labelWidth) / w) : 0
    // keep the grabbed number under the pointer, even when it crosses another.
    if (offsets?.length !== controls.length || !plot.hasAttribute('data-active'))
      offsets = handleOffsets(points, w, plot.clientHeight, offsets, labelWidth)

    let stems = ''
    for (const [i, c] of controls.entries()) {
      const p = points[i],
        d = offsets[i]
      const x = clamp(p.x + d.x, edge, 1 - edge),
        y = clamp(p.y + d.y)
      c.grip = { x, y }
      if (p.x !== x || p.y !== y) stems += plotPoint(p.x, p.y, true) + plotPoint(x, y, false)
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
  function listen(m, bands, current, select) {
    listenAcross(plot, m, bands, {
      current: () => current().index,
      order: () =>
        controls
          .slice()
          .sort((a, b) => a.grip.x - b.grip.x)
          .map((c) => c.index),
      at: (x, y) => closest(current(), { x, y, w: plot.clientWidth, h: plot.clientHeight }).index,
      select
    })
  }
  function hide() {
    pins('')
    for (const c of controls) c.handle.element.hidden = true
  }
  return { position, closest, listen, hide }
}
