import { contactPoint } from '../../knf/patch/catalog.js'
import { clamp } from './patch.js'
import { contact } from './contact.js'
import { placeGroup, positions } from './contact_surface.js'

// capture once per gesture. both directions use the original ratios, even
// after a move through silence or up against the end of a control's range.
export function capture(points, indices, rake = false) {
  const rows = indices.map((i) => ({ ...points[i], i }))
  const first = (key) => Math.min(...rows.map((p) => p[key]))
  const last = (key) => Math.max(...rows.map((p) => p[key]))
  const at = first('at')
  const low = first('hz')
  const high = last('hz')
  const surface = rake && positions(points)
  const places = surface && indices.map((i) => surface[i])
  return {
    rows,
    ...(places && { places, place: Math.min(...places) }),
    spread: places ? Math.max(...places) - Math.min(...places) : last('at') - at,
    at,
    latest: last('at'),
    span: contact.total(rows) - at,
    rise: last('rise'),
    decay: last('decay'),
    level: Math.max(...rows.map((p) => Math.abs(p.level))),
    low,
    high,
    hz: Math.sqrt(low * high),
    width: last('width')
  }
}

const fit = (key, value) => clamp(value, contactPoint[key].min, contactPoint[key].max)

export function shape(points, base, change) {
  if ('place' in change || 'spread' in change)
    placeGroup(
      base.rows.map((p) => points[p.i]),
      change.place,
      {
        key: base.places ? 'place' : 'at',
        from: base.places || base.rows.map((p) => p.at),
        width: change.spread
      }
    )
  const shift = clamp((change.at ?? base.at) - base.at, -base.at, contactPoint.at.max - base.latest)
  const pitch = clamp(
    'low' in change ? change.low / base.low : (change.hz ?? base.hz) / base.hz,
    contactPoint.hz.min / base.low,
    Math.min(contactPoint.hz.max / base.high, contactPoint.width.max / base.width)
  )
  const time = (change.span ?? base.span) / base.span
  const level = change.level ?? base.level
  const gain = base.level ? level / base.level : 0
  for (const p of base.rows) {
    const target = points[p.i]
    if ('at' in change || 'span' in change)
      target.at = fit('at', p.at + shift + (p.at - base.at) * (time - 1))
    if ('level' in change) target.level = fit('level', base.level ? p.level * gain : level)
    if ('hz' in change || 'low' in change) {
      target.hz = fit('hz', p.hz * pitch)
      target.width = fit('width', p.width * pitch)
    }
    if ('rise' in change) target.rise = fit('rise', p.rise * (change.rise / base.rise))
    if ('decay' in change) target.decay = fit('decay', p.decay * (change.decay / base.decay))
    if ('span' in change) {
      // scale the whole action around its first onset. preserve very short
      // attacks at the engine minimum without moving the ends of their tails.
      target.rise = fit('rise', p.rise * time)
      target.decay = fit('decay', p.decay * time + (p.rise * time - target.rise))
      target.sweep = fit('sweep', p.sweep * time)
    }
  }
}

export function dragGroup(base, i, mode, dt, dy) {
  const p = base.rows.find((row) => row.i === i)
  if (mode === 'tail') {
    const duration = contact.end(p) - base.at
    return { span: base.span * Math.max(0, 1 + dt / duration) }
  }
  if (mode === 'rise') return { rise: base.rise * Math.max(0, 1 + dt / p.rise) }
  const strength = Math.abs(p.level) || base.level
  const scale = strength ? Math.sqrt(base.level / strength) : 1
  const edit = contact.move(base, 'place', dt, dy * scale)
  return mode === 'ridge' ? { place: base.place + dt, level: edit.level } : edit
}
