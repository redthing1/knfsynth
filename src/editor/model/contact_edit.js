import { preview } from './choices.js'
import { contact } from './contact.js'
import { anchor, placeGroup, positions } from './contact_surface.js'
import { copy, lookup, write } from './patch.js'

export function contactEdit(s, m, title, drawing, selection) {
  const scope = s.scopeFor(m)
  function apply(p) {
    // a first edit on a local stroke must not share mutable contact rows.
    write(p, lookup(p, m.id), 'contacts', copy(drawing), scope)
  }
  return {
    drawing,
    selection,
    hear() {
      const tap = s.byId.get(s.monitor)
      const before = tap === m || tap?.triggerFrom === m.id ? tap : undefined
      // Listen after the player has counted the crossings in their actual order.
      const trial = preview(s, s.owners.get(m.id), apply, { before })
      if (before && s.band === 'contact') {
        trial.band = 'contact'
        trial.index = selection
      }
      return trial
    },
    commit: (select) => s.edit(title, apply, { select })
  }
}

export function copyContacts(points, indices, rake = false) {
  const x = rake && positions(points)
  return indices.map((i) => (x ? { ...points[i], place: x[i] } : { ...points[i] }))
}

export function pasteContacts(s, m, rows, at) {
  // append to leave every receiving lane at its original index.
  const drawing = [...s.val(m, 'contacts')]
  const selection = rows.map((_, i) => drawing.length + i)
  const plan = contactEdit(s, m, 'Paste contacts', drawing, selection)
  if (s.val(m, 'clock')) {
    // Freeze positions on a private copy. Auditioning cannot change the original.
    for (const i of drawing.keys()) drawing[i] = { ...drawing[i] }
    anchor(drawing)
    contact.insert(drawing, drawing.length - 1, rows)
    return { ...plan, ...placeGroup(drawing.slice(selection[0]), at) }
  }
  const start = Math.min(...rows.map((p) => p.at))
  const shift = contact.insert(drawing, drawing.length - 1, rows, (at ?? start) - start)
  return { ...plan, start: start + shift, shift }
}
