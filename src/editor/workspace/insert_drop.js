import { chain } from '../model/chain.js'
import { moveToGap } from '../model/choices.js'
import { acceptChoice } from './audition.js'
import { editor, get, part, strokeLabel } from './context.js'
import { neighbours } from './insert_picker.js'
import { open } from './navigation.js'

function afterAnchor(spot, here, node, pointer) {
  if (spot.dataset.join) return spot.dataset.side === 'after'
  // on a neighbouring panel only a swap would change the order.
  if (spot.dataset.module) {
    if (here.order[here.index - 1] === node) return true
    if (here.order[here.index + 1] === node) return false
  }
  const rect = spot.getBoundingClientRect()
  return pointer.clientX >= rect.left + rect.width / 2
}

function dropPoint(p, node, spot, pointer) {
  const keys = spot.dataset
  if (keys.newLane) return chain.branchTarget(p, node, get(keys.newLane), editor.session.local)
  if (keys.insertGap != null)
    return {
      owner: get(keys.owner),
      source: get(keys.modSource),
      pin: get(keys.modPin),
      index: +keys.insertGap
    }

  const id = keys.join || keys.insert || keys.module
  if (!id) return { owner: get(keys.lane || keys.part) }
  const anchor = get(id)
  if (!anchor || node === anchor) return
  if (keys.module && (!chain.reorderable(anchor) || chain.isMixer(anchor))) return
  const here = chain.locate(p, anchor)
  const after = afterAnchor(spot, here, node, pointer)
  return {
    owner: here.through.at(-1)?.lane || here.part,
    source: here.source,
    index: here.index + Number(after),
    side: after ? 'after' : 'before'
  }
}

function canDrop(p, node, path, from, to) {
  if (path.newLane) return true
  const fx = chain.stagesAt(p, path)
  if (node.kind === 'amp' && fx !== from.fx) return false
  if (fx[0]?.kind === 'groups' && path.index === 0) return false
  return chain.fits(p, to, node, { from, source: path.source }) && !chain.contains(node, fx)
}

function moveLabel(choice, from, to) {
  const { path, node, target } = choice
  const s = editor.session
  const stroke = from?.pad && s.local && !to ? ' · ' + strokeLabel(s) : ''
  if (path.newLane) return node.name + ' → ' + target + stroke
  const name = path.source ? path.source.name + ' · Mod FX' : path.owner?.name || 'Shared'
  const [left, right] = neighbours(path, to, choice)
  return name + stroke + ' · ' + [left, node.name, right].join(' › ')
}

export function insertDrop(node, target, pointer) {
  const hit = target?.closest(
    '[data-insert],[data-insert-gap],[data-lane],[data-new-lane],[data-join],[data-part],.module[data-module]'
  )
  if (!hit) return
  // A full chain can still move one of its processors into an existing gap.
  const spot = hit.insertTarget || hit
  if (spot.disabled && spot.dataset.insertGap == null) return
  const s = editor.session
  const path = dropPoint(s.p, node, spot, pointer)
  if (!path) return
  const from = part(node.id)
  const to = part(path.owner?.id)
  if (!canDrop(s.p, node, path, from, to)) return
  const choice = moveToGap(s, node, path)
  if (choice.current()) return
  return {
    element: spot,
    label: moveLabel(choice, from, to),
    side: path.side,
    choice,
    commit: () =>
      acceptChoice(
        () => choice,
        (m) => m && open(m.id)
      )
  }
}
