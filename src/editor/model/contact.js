import { contactPoint, limits } from '../../knf/patch/catalog.js'
import { clamp, unique } from './patch.js'

const defaults = Object.fromEntries(Object.entries(contactPoint).map(([k, d]) => [k, d.initial]))
const end = (point) => point.at + point.rise + point.decay
const name = (point, i) => point.name || (point.width ? 'Band ' : 'Tap ') + (i + 1)

// a sample can return to contact launch after changing its reader or gate.
const senders = (part) => part.sources.filter((m) => m.kind === 'contact')
const receivers = (part, from) =>
  part.sources.filter((m) => m.kind === 'take' && (!from || m.triggerFrom === from.id))

function select(view, count, i, mode) {
  let anchor = i
  let indices = [i]
  const range = (a, b) => Array.from({ length: Math.abs(b - a) + 1 }, (_, n) => Math.min(a, b) + n)
  if (mode === 'range') {
    anchor = view.anchor
    indices = range(anchor, i)
  } else if (mode === 'all') {
    indices = range(0, count - 1)
  } else if (mode === 'toggle') {
    if (!view.indices.includes(i)) indices = [...view.indices, i].sort((a, b) => a - b)
    else if (view.indices.length > 1) {
      indices = view.indices.filter((j) => j !== i)
      i = indices.find((j) => j > i) ?? indices.at(-1)
      anchor = i
    }
  }
  return { count, i, anchor, indices }
}

// each selected lane contributes one bit to both the monitor and the waveform.
const mask = (indices) => indices.reduce((bits, i) => bits | (1 << i), 0)

function make(points = [], at = 0, band = false) {
  let seed = 1
  while (points.some((t) => t.seed === seed)) seed++
  const point = { ...defaults, at: clamp(at, 0, contactPoint.at.max), seed }
  if (band) Object.assign(point, { hz: 2400, width: 1600, level: 18, rise: 0.6, decay: 22 })
  return point
}

function add(points, after, kind, position, indices = [after]) {
  const base = points[after]
  const at = position ?? base.at + Math.max(1, Math.min(12, base.decay * 0.4))
  if (kind === 'copy') {
    const rows = indices.map((i) => points[i])
    return insert(points, after, rows, at - base.at)
  }
  if (points.length >= limits.contacts) throw Error('No room for another contact')
  points.splice(after + 1, 0, make(points, at, kind === 'band'))
}

// the whole strike shifts together, even against the time limit.
function insert(points, after, originals, offset = 0, gain = 1) {
  const free = limits.contacts - points.length
  if (originals.length > free) throw Error(originals.length + ' needed · ' + free + ' free')
  const offsets = originals.map((p) => p.at)
  const shift = clamp(offset, -Math.min(...offsets), contactPoint.at.max - Math.max(...offsets))
  for (const p of originals) {
    const next = { ...p, at: clamp(p.at + shift, 0, contactPoint.at.max) }
    next.level *= gain
    if (p.name) next.name = unique(points, p.name)
    points.splice(++after, 0, next)
  }
  return shift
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

// the right edge follows whichever tail ends last. solve the spacing
// against every end so the grabbed start stays at x as that tail changes.
function spacingAt(hits, start, x) {
  let factor = 0
  for (const { at, tail } of hits) {
    const gap = start - x * at
    if (gap <= 0) return Infinity
    factor = Math.max(factor, (x * tail) / gap)
  }
  return factor
}

export const contact = {
  make,
  add,
  insert,
  end,
  total,
  extent,
  move,
  spacingAt,
  name,
  select,
  mask,
  senders,
  receivers
}
