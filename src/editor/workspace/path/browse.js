import { $, $$, span } from '../../fabric/elements.js'
import { editor, get, part } from '../context.js'
import { showPath } from '../readout.js'
import { pathNames, pathStep } from '../subjects.js'
import { into } from '../scroll.js'
import { destination, highlightGap, highlightInputs } from './gaps.js'
import { neighbours, positionOf, sendLine, signalLine } from './preview.js'

function focus(tree, key) {
  if (!key) return
  into(key, tree)
  key.focus({ preventScroll: true })
}

function navigate(event, tree) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
  const key = event.target.closest(pathNames + ', .send-origin')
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
  focus(tree, pathStep(key, delta, across)?.target)
}

function relatedControls(branch, subject, jump) {
  const marked = []
  if (branch) {
    const peers =
      '.path-branch[data-branch="' + branch + '"], .return-strip[data-lane="' + branch + '"]'
    marked.push(...$$(peers))
    if (jump) marked.push(...$$('.path-module[data-jump="' + jump + '"]'))
  }
  if (subject) {
    const id = editor.session.panelId(subject.id)
    const title = $('#editors .board.desk [data-module="' + id + '"] > .module-title')
    if (title) marked.push(title)
  }
  return marked
}

function traceSend(send) {
  const marked = relatedControls(send.to, send)
  const selector = '[data-feed="' + send.id + '"]'
  marked.push(...$$('.feed-strip' + selector + ', .send-link' + selector))
  if (send.from) {
    const sources = $$('.path-module[data-jump="' + send.from + '"]')
    marked.push(...sources.filter((n) => !send.outlet || n.dataset.outlet === send.outlet))
  }
  return { marked, restore: showPath(sendLine(send)) }
}

function tracePath(key) {
  const { jump, join, gap, tap } = key.dataset
  const strip = key.closest('.return-strip')
  const branch = strip?.dataset.lane || key.closest('[data-branch]')?.dataset.branch
  const subject = !gap && get(jump || join || tap || key.dataset.lane || branch)

  let ends, name, clear
  if (gap || join) {
    const tail = key.closest('.path-tail')
    const place = destination(gap ? key : $('.add-insert', tail))
    if (!place) return
    ends = neighbours(place, part(place.owner?.id))
    name = join ? 'Join' : place.owner?.kind === 'parallel' ? '+ Branch' : 'FX'
    clear = join ? highlightInputs([key]) : highlightGap(editor.session.p, place)
  } else if (subject) {
    ends = positionOf(subject)
    name = subject.name
  }

  const processors = subject?.kind === 'lane' ? subject.fx : undefined
  const restore = ends && showPath(signalLine(ends, span('control-value', name), processors))
  const marked = relatedControls(branch, subject, jump)
  return { marked, restore, clear }
}

function hint(key) {
  const feed = key.closest('[data-feed]')?.dataset.feed
  const trace = feed ? traceSend(get(feed)) : tracePath(key)
  if (!trace) return
  const { marked, restore, clear } = trace
  for (const node of marked) node.dataset.preview = ''
  return () => {
    clear?.()
    restore?.()
    for (const node of marked) delete node.dataset.preview
  }
}

export function pathHints(root) {
  const targets = [
    pathNames,
    '[data-gap]',
    '.path-name',
    '.send-origin',
    '.feed-from',
    '.feed-strip .monitor',
    '.path-branch-head .monitor',
    '.lane-controls .monitor'
  ].join(',')
  let clear
  function leave() {
    clear?.()
    clear = undefined
  }
  function describe(event) {
    leave()
    if (event.buttons || editor.session.pending || $('dialog[open]')) return
    if (event.type === 'focusin' && !event.target.matches(':focus-visible')) return
    const key = event.target.closest(targets)
    if (key) clear = hint(key)
  }
  root.addEventListener('pointerover', describe)
  root.addEventListener('focusin', describe)
  for (const type of ['focusout', 'pointerdown', 'pointerleave', 'click'])
    root.addEventListener(type, leave)
  root.clearPreview = leave
}

export function browsePath(tree) {
  tree.addEventListener('keydown', (event) => navigate(event, tree))
  pathHints(tree)
}
