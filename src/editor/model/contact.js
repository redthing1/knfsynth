import { math } from '../../host/wasm/module.js'
import { contactPoint, limits } from '../../knf/patch/catalog.js'
import { clamp, unique } from './patch.js'
import { anchor, freePlace, placeGroup } from './contact_surface.js'

const defaults = Object.fromEntries(
  Object.entries(contactPoint)
    .filter(([, d]) => !d.optional)
    .map(([k, d]) => [k, d.initial])
)
const end = (point) => point.at + point.rise + point.decay
const name = (point, i) => point.name || (point.width ? 'Band ' : 'Tap ') + (i + 1)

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

// Simultaneous contacts keep their drawing order. Silent rows send no hit.
function played(points, player, framesPerMs) {
  const frame = (at) => (framesPerMs ? Math.ceil(at * framesPerMs - 1e-8) : at)
  const rows = points
    .map(({ at, level }, i) => ({ frame: frame(at), level, i }))
    .filter((p) => p.level)
    .sort((a, b) => a.frame - b.frame)
  return new Set(rows.filter((_, j) => math.playsHit(j + 1, player)).map((p) => p.i))
}

// Filter before extracting a group. Otherwise the third hit becomes the first.
function excerpt(points, indices, player, framesPerMs) {
  const heard = player && played(points, player, framesPerMs)
  return indices.map((i) => (heard && !heard.has(i) ? { ...points[i], level: 0 } : points[i]))
}

// Compare attacks at the same oscillator phase. A group keeps its timing.
function atStrike(points, indices, player, framesPerMs) {
  const selected = excerpt(points, indices, player, framesPerMs)
  const start = Math.min(...selected.map((p) => p.at))
  return selected.map((p) => ({ ...p, at: p.at - start }))
}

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

function addRidge(points, after, kind, position, indices = [after]) {
  anchor(points)
  const count = kind === 'copy' ? indices.length : 1
  let target = position
  if (target == null && count === 1) target = freePlace(points)
  if (target == null) {
    const first = Math.min(...indices.map((i) => points[i].place))
    const last = Math.max(...indices.map((i) => points[i].place))
    target = first + (last < 94 ? 5 : -5)
  }
  add(points, after, kind, undefined, indices)
  placeGroup(points.slice(after + 1, after + 1 + count), target)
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
  atStrike,
  played,
  make,
  add,
  addRidge,
  insert,
  end,
  total,
  extent,
  move,
  spacingAt,
  name,
  select
}
