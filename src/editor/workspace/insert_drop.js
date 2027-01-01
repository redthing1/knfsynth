import { $, $$ } from '../fabric/elements.js'
import { chain } from '../model/chain.js'
import { moveToGap } from '../model/choices.js'
import { acceptChoice } from './audition.js'
import { editor } from './context.js'
import { open } from './navigation.js'
import { destination } from './path/gaps.js'

function moveTarget(s, node, key, from) {
  const place = destination(key)
  if (!place || !chain.canMoveTo(s.p, node, place, from)) return
  if (place.owner?.kind === 'parallel')
    return chain.branchTarget(s.p, node, place.owner, s.local, from)
  const order = chain.orderAt(s.p, place)
  const original = order.indexOf(node)
  const at = place.index ?? order.length
  if (original >= 0 && (at === original || at === original + 1)) return
  return place
}

export function showInsertTargets(node, signal) {
  const s = editor.session
  const from = chain.locate(s.p, node)
  const keys = $$('[data-gap]').filter((key) => moveTarget(s, node, key, from))
  const old = $$('[data-insert="' + node.id + '"]')
  for (const key of keys) key.dataset.receives = ''
  for (const key of old) key.dataset.lifted = ''
  signal.addEventListener('abort', () => {
    for (const key of keys) delete key.dataset.receives
    for (const key of old) delete key.dataset.lifted
  })
}

export function insertDrop(node, target, pointer, prior) {
  const row = target?.closest('.path-step')
  const element = target?.closest('[data-gap]') || (row && $('[data-gap]', row))
  if (!element) return
  if (element === prior?.element) return prior
  const s = editor.session
  const path = moveTarget(s, node, element)
  if (!path) return
  const choice = moveToGap(s, node, path)
  return {
    element,
    choice,
    commit: () =>
      acceptChoice(
        () => choice,
        (m) => m && open(m.id)
      )
  }
}
