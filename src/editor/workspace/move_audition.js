import { chain } from '../model/chain.js'
import { moveChoice } from '../model/choices.js'
import { editor } from './context.js'
import { highlightGap } from './path/gaps.js'
import { moveLabel } from './move_picker.js'
import { cancelListen } from './listening.js'
import { beginComparison } from './model_comparison.js'

function currentPosition(node) {
  const s = editor.session
  const { through, part, source, index } = chain.locate(s.p, node)
  return moveChoice(s, node, { owner: through.at(-1)?.lane || part, source, index })
}

// Cross intermediate gaps freely. Build an audition only for the gap
// we settle over, and let Shift go back to the same note in its old path.
export function moveAudition(node, tag, signal, position, shift) {
  const options = { signal, capture: true }
  const start = currentPosition(node)
  let trial, drop, timer, original, shown, clear

  function show() {
    const choice = trial && (original || !drop) ? start : drop?.choice
    if (choice !== shown) {
      tag.replaceChildren(choice ? moveLabel(choice) : node.name)
      shown = choice
    }
    const hint = choice === start ? 'Original' : 'Shift for original'
    tag.dataset.compare = trial ? hint : 'M to hear'
    return choice
  }

  function stop() {
    clearTimeout(timer)
    trial?.finish()
    trial = undefined
    if (!signal.aborted) {
      show()
      position()
    }
  }

  function play() {
    clearTimeout(timer)
    trial.visit(show())
    position()
  }

  function startListening(shift) {
    original = shift
    trial = beginComparison((choice) => choice.hear(), stop)
  }

  function key(event) {
    const down = event.type === 'keydown'
    if (event.key.toLowerCase() === 'm') {
      if (down && (event.ctrlKey || event.metaKey || event.altKey)) return
      event.preventDefault()
      if (!down) return stop()
      if (event.repeat || trial) return
      startListening(event.shiftKey)
      play()
    } else if (trial && event.key === 'Shift' && !event.repeat) {
      original = down
      play()
    }
  }

  // M can already be following the signal when the drag starts.
  tag.dataset.compare = 'M to hear'
  if (cancelListen()) {
    startListening(shift)
    timer = setTimeout(play, 60)
  }
  window.addEventListener('keydown', key, options)
  window.addEventListener('keyup', key, options)
  return {
    aim(next) {
      clear?.()
      drop = next
      clear = drop && highlightGap(editor.session.p, drop.choice.gap)
      show()
      if (!trial || original) return
      clearTimeout(timer)
      timer = setTimeout(play, 60)
    },
    finish() {
      clear?.()
      stop()
      delete tag.dataset.compare
    }
  }
}
