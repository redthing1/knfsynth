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

// Show which signals meet at this point. At a nested join the set stops
// at the split that owns it, even if a branch contains another mixer.
function contributors(key) {
  const step = key.closest('.path-step')
  if (!step) return []
  if (!step.matches('.path-tail')) return [step]
  const fork = step.parentElement
  if (fork.matches('.path-inputs')) return $$('.path-source', fork)
  return [
    ...$$(':scope > .path-branches > .path-branch > .path-branch-head', fork),
    ...$$(':scope > .path-branches > .path-direct > .path-children > .path-source', fork)
  ]
}

export function highlightInputs(keys) {
  const inputs = keys.flatMap(contributors)
  for (const step of inputs) step.dataset.carries = ''
  return () => {
    for (const step of inputs) delete step.dataset.carries
  }
}

export function highlightGap(p, place, beside) {
  if (beside) {
    const peers = $$('.path-step > [data-jump="' + beside.id + '"]')
    const rows = peers.map((peer) => peer.parentNode)
    for (const row of rows) row.dataset.carries = ''
    return () => {
      for (const row of rows) delete row.dataset.carries
    }
  }
  const slots = $$('[data-gap="' + address(p, place) + '"]')
  const clear = highlightInputs(slots)
  for (const key of slots) key.dataset.placing = ''
  return () => {
    for (const key of slots) delete key.dataset.placing
    clear()
  }
}
