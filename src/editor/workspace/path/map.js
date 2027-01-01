import { $, $$, div, gap, head, short, span } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { groups } from '../../model/groups.js'
import { editor, get, selectedPort } from '../context.js'
import { refresh } from '../live.js'
import { open, openPart } from '../navigation.js'
import { sendButton, sendLink } from '../sends.js'
import { addSound } from '../source_picker.js'
import { browsePath } from './browse.js'
import { signalPath } from './inputs.js'
import { line, moduleLink } from './series.js'

function output(b) {
  const { p } = editor.session
  if (!b) return line('path-out', moduleLink(p.main))
  const lane = groups.destination(p, b)
  const destination = lane?.name ?? (groups.mixer(p) && 'Direct')
  const name = destination ? 'Shared · ' + destination : 'Shared'
  const link = short(
    b.name + ' → ' + name,
    [symbol('next'), name],
    () => (lane ? open(lane.id) : openPart(null)),
    'node-button output-link'
  )
  if (lane) link.dataset.lane = lane.id
  link.dataset.listen = b.id
  return div(
    'path-outputs',
    line('path-out', link, gap(), sendButton(b)),
    (b.sends || []).map((send) => sendLink(send))
  )
}

export function pathView(b) {
  const name = b ? (editor.session.group.length > 1 ? b.name : 'Per note') : 'Shared'
  const action = b ? addSound(b) : null
  const title = head('group-label', span('path-title', name), gap(), action)
  const tree = div('path-scroll', signalPath(b), output(b))
  browsePath(tree)
  const frame = div('signal-path', title, tree)
  frame.dataset.owner = b?.id || 'bus'
  return frame
}

// Capture before detaching the old tree. Once detached it reports zero
// scroll, even if the player was halfway through a long branch.
export function rememberPath(previous) {
  if (!previous) return () => {}
  const tree = $('.path-scroll', previous)
  tree.clearPreview()
  const { focus, owner } = previous.dataset
  const top = tree.scrollTop
  return (next) => {
    if (next.dataset.owner !== owner) return
    if (focus) next.dataset.focus = focus
    $('.path-scroll', next).scrollTop = top
  }
}

export function replacePath(b) {
  const previous = $('#map .signal-path')
  const restore = rememberPath(previous)
  const next = pathView(b)
  previous.replaceWith(next)
  restore(next)
  refresh()
  return next
}

function revealStep(step, path) {
  for (let node = step; node && node !== path; node = node.parentElement) {
    if (node.hidden && node.matches('.path-branches,.path-children'))
      $('.path-fold', node.previousElementSibling)?.reveal()
  }
  const row = step.closest('.inline-send, .path-step') || step
  const region = $('.path-scroll', path)
  const bounds = row.getBoundingClientRect()
  const frame = region.getBoundingClientRect()
  if (bounds.top < frame.top || bounds.bottom > frame.bottom)
    region.scrollTop += bounds.top - frame.top - (frame.height - bounds.height) / 2
}

// The selected part has one path in every view. Following a note or
// listening to a branch does not change the selection.
export function syncPath(locate = false) {
  const { session, view } = editor
  const id = session.panelId(view.focus)
  const b = get(view.part)
  let path = $('#map .signal-path')
  if (!path) return
  if (path.dataset.owner !== (b?.id || 'bus')) path = replacePath(b)
  const outlet = selectedPort(get(id))
  const focus = view.focus + '/' + outlet
  const changed = path.dataset.focus !== focus
  if (!changed) {
    const current = $('[data-selected]', path)
    if (current) {
      if (locate) revealStep(current, path)
      return
    }
  }
  path.dataset.focus = focus
  const lane = session.laneFor(view.focus)
  const feed = $('[data-feed="' + view.focus + '"]', path)
  const row = lane && $('[data-lane="' + lane.id + '"]', path)
  const choices = $$('[data-jump="' + id + '"]', path)
  const main = choices.find(
    (n) => !n.closest('.path-wire') && (!outlet || n.dataset.outlet === outlet)
  )
  const current = feed || row || main || choices[0]
  for (const n of $$('[data-selected]', path)) delete n.dataset.selected
  if (!current) return
  current.dataset.selected = ''
  if (changed || locate) revealStep(current, path)
}
