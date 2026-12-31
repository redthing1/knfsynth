import { math } from '../../host/wasm/module.js'
import { contactPoint, limits, referenceBpm } from '../../knf/patch/catalog.js'
import { exchangeChoice } from './choices.js'
import { contact } from './contact.js'
import { same } from './changes.js'
import { clamp, read, write } from './patch.js'

export const dustFields = ['rate', 'scatter', 'seed', 'size', 'sync']
export const dustRate = (m, bpm) => (m.sync ? (m.rate * bpm) / referenceBpm : m.rate)
export const dustPeriods = (rate) => clamp(rate * 0.75, 4, 36)

// Fit one pitched tap to the two lobes of Dust's pressure pulse. Size sets
// its zero crossing. A falling pitch lets the second lobe ring longer.
function pulse(size) {
  return {
    hz: Math.max(contactPoint.hz.min, 152 / size),
    rise: Math.max(contactPoint.rise.min, 0.38 * size),
    decay: 4.08 * size,
    bend: 26.25,
    sweep: Math.max(contactPoint.sweep.min, 0.96 * size)
  }
}

// Keep starts at full precision even when the ruler rounds them for display.
export function dustRun(model, bpm, first, count) {
  const { impacts } = math.dustImpacts(model, first, count)
  const period = 1000 / dustRate(model, bpm)
  const rows = []
  let at = 0
  for (let i = 0; i < impacts.length; i += 2) {
    rows.push({ at, level: impacts[i] })
    at += period * impacts[i + 1]
  }
  return rows
}

export function dustTaps(model, bpm, first = 0, count = limits.contacts) {
  const rows = dustRun(model, bpm, first, Math.min(count, limits.contacts))
  const tap = pulse(model.size)
  const contacts = []
  for (const { at, level } of rows) {
    if (at > contactPoint.at.max) break
    contacts.push({ ...contact.make(contacts), ...tap, at, level: 100 * level })
  }
  return contacts
}

export function keepDust(
  s,
  m,
  { first = 0, count = limits.contacts, bpm = s.p.seq.bpm, live } = {}
) {
  const { amp, pad } = s.owners.get(m.id)
  const scope = s.scopeFor(m)
  function drawing(where) {
    const settings = Object.fromEntries(
      dustFields.map((k) => {
        const heard = live && (scope === where || (!scope && !s.has(m, k, where)))
        return [k, heard ? live[k] : read(s.p, m, k, where)]
      })
    )
    const duration = read(s.p, amp, 'duration', where)
    const contacts = dustTaps(settings, bpm, first, count)
    return { contacts, stretch: 100 / duration, spacing: 1, clock: 0 }
  }
  // A new Contact inherits both strokes. If a drawing already exists,
  // replace just the one the musician is editing.
  const scopes = m.variants?.contact ? [scope] : pad ? ['', pad + 'A', pad + 'B'] : ['']
  const drawings = new Map(scopes.map((where) => [where, drawing(where)]))
  const exchange = exchangeChoice(s, m, 'contact', (p, node) => {
    for (const [where, values] of drawings) {
      for (const [key, value] of Object.entries(values)) {
        if (same(read(p, node, key, where), value)) continue
        write(p, node, key, same(node[key], value) ? node[key] : value, where)
      }
    }
  })
  const { contacts } = drawings.get(scope)
  const span = contacts.at(-1).at
  return {
    ...exchange,
    contacts,
    span,
    hear: () => ({ ...exchange.hear(), listenMs: Math.max(1000, span + 350) })
  }
}
