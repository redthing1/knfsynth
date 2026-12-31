import { preview } from './choices.js'
import { contact } from './contact.js'
import { copy, lookup, write } from './patch.js'

export function contactEdit(s, m, title, drawing, selection) {
  const scope = s.scopeFor(m)
  function apply(p, points = drawing) {
    // a first edit on a local stroke must not share mutable contact rows.
    write(p, lookup(p, m.id), 'contacts', copy(points), scope)
  }
  return {
    drawing,
    selection,
    hear() {
      const tap = s.byId.get(s.monitor)
      const before = tap === m || tap?.triggerFrom === m.id ? tap : undefined
      const isolate = before && s.band === 'contact'
      const player = isolate &&
        before.kind === 'take' && {
          first: s.val(before, 'first'),
          every: s.val(before, 'every')
        }
      const active = isolate ? contact.excerpt(drawing, selection, player) : drawing
      return preview(
        s,
        s.owners.get(m.id),
        (p) => {
          apply(p, active)
          if (player) {
            const take = lookup(p, before.id)
            for (const key of ['first', 'every']) write(p, take, key, 1, s.scopeFor(before))
          }
        },
        { before }
      )
    },
    commit: (select) => s.edit(title, apply, { select })
  }
}

export function copyContacts(points, indices) {
  return indices.map((i) => ({ ...points[i] }))
}

export function pasteContacts(s, m, rows, at) {
  // append to leave every receiving lane at its original index.
  const drawing = [...s.val(m, 'contacts')]
  const start = Math.min(...rows.map((p) => p.at))
  const selection = rows.map((_, i) => drawing.length + i)
  const shift = contact.insert(drawing, drawing.length - 1, rows, (at ?? start) - start)
  return { ...contactEdit(s, m, 'Paste contacts', drawing, selection), start: start + shift, shift }
}
