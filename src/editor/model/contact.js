import { contactPoint, limits } from '../../knf/patch/catalog.js'
import { clamp, unique } from './patch.js'

const defaults = Object.fromEntries(Object.entries(contactPoint).map(([k, d]) => [k, d.initial]))
const end = (point) => point.at + point.rise + point.decay
const name = (point, i) => point.name || (point.width ? 'Band ' : 'Tap ') + (i + 1)

function make(points = [], at = 0, band = false) {
  let seed = 1
  while (points.some((t) => t.seed === seed)) seed++
  const point = { ...defaults, at: clamp(at, 0, contactPoint.at.max), seed }
  if (band) Object.assign(point, { hz: 2400, width: 1600, level: 18, rise: 0.6, decay: 22 })
  return point
}

function add(points, after, kind, position) {
  if (points.length >= limits.contacts) throw Error('No room for another contact')
  const base = points[after]
  const copy = kind === 'copy'
  const at = position ?? base.at + Math.max(1, Math.min(12, base.decay * 0.4))
  const point = copy
    ? { ...base, at: Math.min(at, contactPoint.at.max) }
    : make(points, at, kind === 'band')
  if (copy && base.name) point.name = unique(points, base.name)
  points.splice(after + 1, 0, point)
}

const total = (points) => Math.max(...points.map(end))
const extent = (points) => Math.max(10, total(points) * 1.08)

// hold the ruler still during a drag. an outward pull may go beyond the
// current frame, then fitting shows the entire new gesture on release.
function move(point, mode, dt, dy) {
  const set = (key, value) => {
    const { min, max } = contactPoint[key]
    return clamp(Math.round(value * 100) / 100, min, max)
  }
  if (mode === 'tail') return { decay: set('decay', point.decay + dt) }
  if (mode === 'rise') return { rise: set('rise', point.rise + dt) }
  const at = dt ? set('at', point.at + dt) : point.at
  if (!dy) return { at, level: point.level }
  const magnitude = clamp(Math.sqrt(Math.abs(point.level) / 100) - dy)
  const level = set('level', (point.level < 0 ? -100 : 100) * magnitude ** 2)
  return { at, level }
}

export const contact = { make, add, end, total, extent, move, name }
