import { $, div, gap, row, span, short } from '../fabric/elements.js'
import { menu } from '../fabric/controls.js'
import { defs } from '../../knf/patch/catalog.js'
import { groups } from '../model/groups.js'
import { editor, part, val, sendName } from '../workspace/context.js'
import { level, number, power, toggle } from '../workspace/controls.js'
import { groupInput } from '../workspace/groups.js'
import { addPathButton, laneActions } from '../workspace/insert_actions.js'
import { listenOnHold, solo, tap } from '../workspace/listening.js'
import { live, liveSize } from '../workspace/live.js'
import { open } from '../workspace/navigation.js'
import { pathHints } from '../workspace/path/browse.js'
import { pathMeter } from '../workspace/path/meters.js'
import { positionOf } from '../workspace/path/preview.js'
import { branchSteps } from '../workspace/path/series.js'
import { sendActions, openSender, editSendButton } from '../workspace/sends.js'
import { branchInput, divisionPlot } from './division.js'

function gain(node) {
  const control = level(node, 'level', 'return-level')
  const rail = $('.kf-rail', control)
  rail.append(pathMeter(node))
  rail.parentNode.title +=
    node.kind === 'feed' ? ' · Sent signal' : ' · Signal before and after level'
  return control
}

function sendRow(m, lane) {
  const name = sendName(m)
  const from = short(
    'Open ' + name,
    sendName(m, true),
    () => openSender(m),
    'node-button feed-from'
  )
  from.title += ' · Hold to hear · M ↑↓ sends'
  listenOnHold(from)
  const line = row(
    'feed-strip',
    power(m),
    solo(m),
    editSendButton(m),
    from,
    tap(m),
    gain(m),
    menu(name + ' → ' + lane.name + ' options', () => sendActions(m), '', 'plain')
  )
  line.dataset.feed = m.id
  return live(line, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
}

// The path owns order. Each mixer edits just the branches meeting here,
// with the same levels and stereo controls visible all the way down.
function branch(stage, lane) {
  const grouped = stage.kind === 'groups'
  const label = short('Select ' + lane.name, lane.name, () => open(lane.id), 'flat path-name')
  label.title = lane.name + ' · Hold and slide to hear · M ↑↓ branches'
  listenOnHold(label)

  const controls = row(
    'lane-controls',
    power(lane),
    row(
      'lane-flow',
      label,
      grouped ? groupInput(lane) : branchInput(lane, stage),
      branchSteps(lane, part(lane.id))
    ),
    toggle(lane, 'invert', { style: 'icon polarity', icon: 'polarity' }),
    tap(lane)
  )
  const line = div(
    'return-strip',
    controls,
    gain(lane),
    number(lane, 'pan'),
    number(lane, 'stereo'),
    menu(lane.name + ' options', () => laneActions(lane), '', 'plain')
  )
  line.dataset.lane = lane.id
  const block = div('branch-row', line)
  if (grouped && !part(lane.id)) {
    for (const send of groups.connections(editor.session.p, lane)) block.append(sendRow(send, lane))
  }
  return live(block, (n) => n.classList.toggle('muted-path', !val(lane, 'on')))
}

function headings(stage) {
  const input =
    stage.kind === 'groups' ? (part(stage.id) ? 'Sources' : 'Parts') : positionOf(stage)[0]
  const name = span('signal-label', input)
  name.dataset.listen = stage.id
  name.dataset.band = 'input'
  name.title = input + ' → ' + stage.name
  const origin = row('lane-controls', tap(stage, 'input'), name)
  const labels = ['level', 'pan', 'stereo'].map((field) => span('mix-name', defs.lane[field].name))
  return div('split-in', origin, labels)
}

export function mountParallel(card, stage) {
  const lanes = div(
    'returns',
    stage.lanes.map((lane) => branch(stage, lane))
  )
  lanes.dataset.paths = stage.id
  pathHints(lanes)
  liveSize(lanes, ({ height }) => lanes.classList.toggle('compact', height < 90))
  const mix = row(
    'return-mix',
    addPathButton(stage),
    gap(),
    span('mix-name', 'Mix'),
    level(stage, 'mix', 'return-level'),
    tap(stage)
  )
  if (stage.kind === 'parallel') card.append(divisionPlot(stage))
  card.append(headings(stage), lanes, mix)
  return card
}
