import { contactPoint, limits } from '../../knf/patch/catalog.js'
import { preview } from './choices.js'
import { contact } from './contact.js'
import { clamp, copy, lookup, write } from './patch.js'

export function bounceRoom(points, indices) {
  const latest = Math.max(...indices.map((i) => points[i].at))
  const span = contactPoint.at.max - latest
  const hits = 1 + Math.floor((limits.contacts - points.length) / indices.length)
  const step = 10 ** -contactPoint.at.digits
  return { span, hits, available: hits > 1 && latest <= contactPoint.at.max - step }
}

// interpolate hand-drawn accents when changing count. times are fractions
// of the span, gains are relative to the underlying decay.
const straight = [
  { time: 0, gain: 1 },
  { time: 1, gain: 1 }
]
function sample(profile, t) {
  const x = t * (profile.length - 1)
  if (Number.isInteger(x)) return profile[x]
  const i = Math.floor(x)
  const a = profile[i]
  const b = profile[i + 1]
  return {
    time: a.time + (x - i) * (b.time - a.time),
    gain: a.gain + (x - i) * (b.gain - a.gain)
  }
}

// this time warp stays monotone and inverts by reversing the control.
const warp = (t, amount) => t / (t + (1 - t) * 2 ** (-amount / 40))

export function strikes({ hits, span, tighten, end }, profile = straight) {
  return Array.from({ length: hits }, (_, i) => {
    const t = i / (hits - 1)
    const { time, gain } = sample(profile, t)
    const envelope = (end / 100) ** t
    return { time, gain, envelope, at: span * warp(time, tighten), level: clamp(gain * envelope) }
  })
}

export function moveStrike(hits, index, at, level, tighten) {
  const profile = hits.map(({ time, gain }) => ({ time, gain }))
  const hit = hits[index]
  if (index && at !== hit.at) {
    const span = hits.at(-1).at
    const left = hits[index - 1].at
    const right = hits[index + 1].at
    const gap = Math.min(0.1, span / 200, hit.at - left, right - hit.at)
    const next = clamp(at, left + gap, right - gap)
    profile[index].time = warp(next / span, -tighten)
  }
  if (level !== hit.level) profile[index].gain = clamp(level, 0.01, 1) / hit.envelope
  return profile
}

export function bounce(s, m, indices, hits) {
  const scope = s.scopeFor(m)
  const original = s.val(m, 'contacts')
  const room = bounceRoom(original, indices)
  if (!room.available || hits.length > room.hits || hits.at(-1).at > room.span)
    throw Error('No room for this bounce')

  const selection = [...indices]
  const drawing = [...original]
  for (const hit of hits.slice(1)) {
    const i = selection.at(-1)
    contact.duplicate(drawing, i, indices, hit.at, hit.level)
    for (let j = 1; j <= indices.length; j++) selection.push(i + j)
  }
  // a soft grace note should leave the full hit behind it intact.
  for (const i of indices) drawing[i] = { ...original[i], level: original[i].level * hits[0].level }

  function apply(p, points = drawing) {
    // a first edit on a local stroke must not share mutable contact rows.
    write(p, lookup(p, m.id), 'contacts', copy(points), scope)
  }
  return {
    drawing,
    selection,
    hear() {
      const alone = s.monitor === m.id && s.band === 'contact'
      const active = alone ? selection.map((i) => drawing[i]) : drawing
      const before = s.monitor === m.id ? m : undefined
      return preview(s, s.owners.get(m.id), (p) => apply(p, active), { before })
    },
    commit: (select) => s.edit('Bounce contacts', apply, { select })
  }
}
