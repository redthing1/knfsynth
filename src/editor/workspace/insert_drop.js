import { chain } from '../model/chain.js'
import { moveToGap } from '../model/choices.js'
import { acceptChoice } from './audition.js'
import { editor } from './context.js'
import { open } from './navigation.js'
import { destination } from './path/gaps.js'

export function insertDrop(node, target, pointer, prior) {
  const element = target?.closest('[data-gap]')
  if (!element) return
  if (element === prior?.element) return prior
  const s = editor.session
  const place = destination(element)
  if (!place) return
  const path =
    place.owner?.kind === 'parallel' ? chain.branchTarget(s.p, node, place.owner, s.local) : place
  if (!path || !chain.canMoveTo(s.p, node, path)) return
  const choice = moveToGap(s, node, path)
  if (choice.current()) return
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
