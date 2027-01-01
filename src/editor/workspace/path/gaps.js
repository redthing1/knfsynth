import { chain } from '../../model/chain.js'
import { $$ } from '../../fabric/elements.js'
import { editor, get } from '../context.js'

// The same connection can be shown in the path, a mixer and the picker.
// Identify the neighbours, so a redraw cannot turn a drag into another edit.
function address(p, place) {
  const { owner, source, band } = place
  if (owner?.kind === 'parallel') return owner.id + '/branch'
  const order = chain.orderAt(p, place)
  const at = place.index ?? order.length
  return [owner?.id, source?.id, band ? 'band' : '', order[at - 1]?.id, order[at]?.id].join('/')
}

export function bindGap(button, place) {
  button.dataset.gap = address(editor.session.p, place)
  button.destination = place
  return button
}

export function destination(button) {
  const place = button.destination
  if (!place) return
  if ([place.owner, place.source, place.pin].some((m) => m && get(m.id) !== m)) return
  if (button.dataset.gap === address(editor.session.p, place)) return place
}

export function highlightGap(p, place) {
  const slots = $$('[data-gap="' + address(p, place) + '"]')
  for (const key of slots) key.dataset.placing = ''
  return () => {
    for (const key of slots) delete key.dataset.placing
  }
}
