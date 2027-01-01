import { $, span } from '../../fabric/elements.js'
import { editor, get, part } from '../context.js'
import { showPath } from '../readout.js'
import { pathNames, pathStep } from '../subjects.js'
import { into } from '../scroll.js'
import { destination, highlightInputs } from './gaps.js'
import { neighbours, positionOf, signalLine } from './preview.js'

function focus(tree, key) {
  if (!key) return
  into(key, tree)
  key.focus({ preventScroll: true })
}

function navigate(event, tree) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
  const key = event.target.closest(pathNames)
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
      if (heading) return focus(tree, $(pathNames, heading))
    }
  }
  focus(tree, pathStep(key, delta)?.target)
}

function hint(key, board) {
  const { jump, lane, join, gap } = key.dataset
  const node = !gap && get(editor.session.panelId(jump || lane || join))
  const subject = get(lane) || node

  let ends, name, clear
  if (gap || join) {
    const tail = key.closest('.path-tail')
    const place = destination(gap ? key : $('.add-insert', tail))
    if (!place) return
    ends = neighbours(place, part(place.owner?.id))
    name = join ? 'Join' : place.owner?.kind === 'parallel' ? '+ Branch' : 'FX'
    if (tail) clear = highlightInputs([key])
  } else if (subject) {
    ends = positionOf(subject)
    name = subject.name
  }
  const restore = ends && showPath(signalLine(ends, span('control-value', name)))

  const id = node && board?.destination(node.id)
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
    clear?.()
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
    const key = event.target.closest(pathNames + ', [data-gap]')
    if (key) clear = hint(key, $('#editors .board.desk'))
  }
  tree.addEventListener('keydown', (event) => navigate(event, tree))
  tree.addEventListener('pointerover', describe)
  tree.addEventListener('focusin', describe)
  for (const type of ['focusout', 'pointerdown', 'pointerleave', 'click'])
    tree.addEventListener(type, leave)
  tree.clearPreview = leave
}
