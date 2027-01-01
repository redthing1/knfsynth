import { $, $$, span } from '../../fabric/elements.js'
import { editor, get, part } from '../context.js'
import { showPath } from '../readout.js'
import { into } from '../scroll.js'
import { destination } from './gaps.js'
import { neighbours, positionOf, signalLine } from './preview.js'

const names = '.path-module, .path-lane, button.path-join, .output-link, .send-link'

function focus(tree, key) {
  if (!key) return
  into(key, tree)
  key.focus({ preventScroll: true })
}

// Keyboard navigation and listening walk the same visible rows.
export function pathStep(label, delta) {
  const strip = label.closest('.path-scroll')
  if (!strip) return
  const steps = $$(names, strip).filter((key) => key.offsetWidth)
  const row = label.closest('.path-step, .inline-send')
  const index = label.matches(names)
    ? steps.indexOf(label)
    : steps.findIndex((key) => row?.contains(key))
  if (index >= 0) return { strip, target: steps[index + delta] }
}

function navigate(event, tree) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
  const key = event.target.closest(names)
  if (!key) return
  const row = key.closest('.path-step')
  if (event.key === 'Insert' || event.key === '+') {
    if (!row) return
    const add = $('.add-insert', row)
    if (!add) return
    event.preventDefault()
    return add.click()
  }
  const across = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
  const delta = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -1, ArrowRight: 1 }[event.key]
  if (!delta) return
  event.preventDefault()
  if (across && row) {
    const fold = $('.path-fold', row)
    if (fold && fold.getAttribute('aria-expanded') === String(delta < 0)) return fold.click()
    if (delta < 0) {
      const parent = row.closest('.path-children, .path-branches')
      const heading = parent?.previousElementSibling
      if (heading) return focus(tree, $(names, heading))
    }
  }
  focus(tree, pathStep(key, delta)?.target)
}

function hint(key, board) {
  if (key.dataset.gap) {
    const place = destination(key)
    if (place) {
      const ends = neighbours(place, part(place.owner?.id))
      return showPath(
        signalLine(
          ends,
          span('control-value', place.owner?.kind === 'parallel' ? '+ Branch' : 'FX')
        )
      )
    }
    return
  }

  const { jump, lane, join } = key.dataset
  const node = get(editor.session.panelId(jump || lane || join))
  if (!node) return
  const subject = get(lane) || node
  const ends = positionOf(subject)
  const restore = ends && showPath(signalLine(ends, span('control-value', subject.name)))

  const id = board?.destination(node.id)
  const title = id && $('[data-module="' + id + '"] > .module-title', board)
  const label = title && $('.node-title', title)
  if (title) title.dataset.preview = ''
  let cue
  if (label && id !== node.id) {
    const room =
      label.parentElement.getBoundingClientRect().right - label.getBoundingClientRect().right
    if (room > 40) {
      cue = span('path-cue', '→ ' + node.name)
      cue.style.maxWidth = room - 6 + 'px'
      cue.setAttribute('aria-hidden', 'true')
      label.append(cue)
    }
  }
  return () => {
    restore?.()
    cue?.remove()
    if (title) delete title.dataset.preview
  }
}

export function browsePath(tree) {
  let clear
  function leave() {
    clear?.()
    clear = undefined
  }
  function describe(event) {
    leave()
    if (event.buttons || editor.session.pending || $('dialog[open]')) return
    if (event.type === 'focusin' && !event.target.matches(':focus-visible')) return
    const key = event.target.closest(names + ', [data-gap]')
    if (key) clear = hint(key, $('#editors .board.desk'))
  }
  tree.addEventListener('keydown', (event) => navigate(event, tree))
  tree.addEventListener('pointerover', describe)
  tree.addEventListener('focusin', describe)
  for (const type of ['focusout', 'pointerdown', 'pointerleave', 'click'])
    tree.addEventListener(type, leave)
  tree.clearPreview = leave
}
