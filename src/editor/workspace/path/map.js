import { $, $$, div, gap, head, short, span } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { groups } from '../../model/groups.js'
import { editor, get, part, selectedPort } from '../context.js'
import { insertButton } from '../insert_actions.js'
import { paintControls } from '../live.js'
import { open, openPart } from '../navigation.js'
import { into } from '../scroll.js'
import { sendButton, sendLink } from '../sends.js'
import { addSound } from '../source_picker.js'
import { browsePath } from './browse.js'
import { signalPath } from './inputs.js'
import { line, moduleLink } from './series.js'

function output(b) {
  const { p } = editor.session
  if (!b) return line('path-out', moduleLink(p.main))
  const lane = groups.destination(p, b)
  const name = lane?.name ?? (groups.mixer(p) ? 'Direct' : 'Shared')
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
  const action = b ? addSound(b) : insertButton(null, { name: 'Add shared insert' })
  const title = head('group-label', span('path-title', name), gap(), action)
  const tree = div('path-scroll', signalPath(b), output(b))
  browsePath(tree)
  const frame = div('signal-path', title, tree)
  frame.dataset.owner = b?.id || 'bus'
  return frame
}

export function replacePath(b) {
  const next = pathView(b)
  const previous = $('#map .signal-path')
  const tree = $('.path-scroll', previous)
  tree.clearPreview()
  const scroll = tree.scrollTop
  previous.replaceWith(next)
  paintControls(next)
  if (next.dataset.owner === previous.dataset.owner) $('.path-scroll', next).scrollTop = scroll
  return next
}

function revealStep(step, path) {
  for (let node = step; node && node !== path; node = node.parentElement) {
    if (node.hidden && node.matches('.path-branches,.path-children'))
      $('.path-fold', node.previousElementSibling)?.reveal()
  }
  into(step, $('.path-scroll', path))
}

// The selected part has one path in every view. Following a note or
// listening to a branch does not change the selection.
export function syncPath() {
  const { session, view } = editor
  const id = session.panelId(view.focus)
  const b = part(id)
  let path = $('#map .signal-path')
  if (!path) return
  if (path.dataset.owner !== (b?.id || 'bus')) path = replacePath(b)
  const outlet = selectedPort(get(id))
  const focus = view.focus + '/' + outlet
  if (path.dataset.focus === focus) return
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
  revealStep(current, path)
}
