import { fields, shapes } from '../../knf/patch/catalog.js'

const keys = (a, b) => new Set([...Object.keys(a), ...Object.keys(b)])
function same(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false

  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i] && !same(a[i], b[i])) return false
    }
    return true
  }

  const fields = Object.keys(a)
  if (Array.isArray(b) || fields.length !== Object.keys(b).length) return false
  return fields.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
}

// a part owns one set of processor states per member. a count change
// needs fresh storage, even if it only affects the alternate stroke.
export const needsPreparation = (key) => key === 'stack'

// history already owns both sides of an edit. derive the smallest player
// update here, without keeping a shadow copy of the instrument in each host.
function changes(before, after) {
  const out = []

  function change(id, key, from, to, scope = '') {
    if (!same(from, to)) out.push({ id, key, scope, value: to ?? null })
  }

  function strokes() {
    for (const scope of keys(before.local, after.local)) {
      const a = before.local[scope] || {}
      const b = after.local[scope] || {}
      for (const path of keys(a, b)) {
        const [id, key] = path.split('.')
        change(id, key, a[path], b[path], scope)
      }
    }
  }

  function visit(a, b) {
    if (a === b) return true
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
    if (Array.isArray(a))
      return Array.isArray(b) && a.length === b.length && a.every((v, i) => visit(v, b[i]))
    if (a.id !== b.id || a.kind !== b.kind) return false

    const controls = fields[a.kind]
    const drawing = shapes[a.kind]?.key
    for (const key of keys(a, b)) {
      if (a[key] === b[key]) continue
      // a control wins over a same-named display property, e.g. noise color.
      if (controls?.includes(key) || key === drawing || (a.kind === 'event' && key === 'holds')) {
        change(a.id, key, a[key], b[key])
        continue
      }
      if (key === 'name' || key === 'color' || key === 'variants') continue
      if (a.kind === 'macro' && key === 'host') continue
      if (a === before && (key === 'views' || key === 'serial' || key === 'automation')) continue
      if (a.kind === 'pad' && (key === 'main' || key === 'alt')) continue
      if (a.kind === 'transport' && key === 'meter') continue

      if (a === before && key === 'local') {
        strokes()
      } else if (!visit(a[key], b[key])) {
        // any unknown structural field must go through full graph preparation.
        return false
      }
    }
    return true
  }

  if (!visit(before, after) || out.some(({ key }) => needsPreparation(key))) return null
  return out
}

// A/B can carry a different performance. a different control value,
// event id or chord ordering alone should never rewind the local loop.
function samePhrase(a, b) {
  if (a.seq.steps !== b.seq.steps || a.seq.events.length !== b.seq.events.length) return false
  function notes(p) {
    const pads = new Map(p.pads.map((pad) => [pad.id, pad.key]))
    return p.seq.events
      .map(({ step, offset, key, pad, hold }) =>
        [step, offset, pads.get(pad) ?? key, hold].join('/')
      )
      .sort()
  }
  return same(notes(a), notes(b))
}

export { changes, same, samePhrase }
