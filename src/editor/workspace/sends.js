import { cmd, row, short, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { address } from '../model/patch.js'
import { remove } from '../model/compose.js'
import { groups } from '../model/groups.js'
import { editor, get, partName, part, strokeLabel, val, sendName, sourceName } from './context.js'
import { pathMeter } from './path/meters.js'
import { inputButton } from './assignments.js'
import { number } from './controls.js'
import { chooseSend, editSend } from './send_picker.js'
import { pickerButton } from './module_picker.js'
import { listen, listenOnHold, soloAction } from './listening.js'
import { openPort } from './ports.js'
import { live } from './live.js'
import { beginVisit, open, returnFromVisit, saveEditors, visitOrigin } from './navigation.js'

function visitSend(send, back) {
  const { view } = editor
  const owner = part(send.id)
  const lane = get(send.to)
  const to = back ? owner : lane
  if (view.visit?.send === send.id && visitOrigin() === to) return returnFromVisit()

  saveEditors(beginVisit(back ? lane : owner, to, send))
  if (back) openPort(groups.origin(owner, send), send.outlet === 'band')
  else open(send.id)
}

export function openSender(send) {
  visitSend(send, true)
}

export function sendAction(parts, origin = {}) {
  const s = editor.session
  const local = s.local && parts.some((b) => s.applies(b))
  const what = sourceName(origin)
  const label = 'Send ' + (what ? what + ' ' : '') + 'to…' + (local ? ' · ' + strokeLabel(s) : '')
  return cmd(label, (anchor) => chooseSend(anchor, parts, origin))
}

export function sendButton(b) {
  return pickerButton(
    'Send from ' + partName(b),
    '+ Send',
    (anchor) => chooseSend(anchor, [b]),
    'key'
  )
}

export function editSendButton(m, name = 'Send') {
  const label = 'Edit send · ' + sendName(m) + ' → ' + get(m.to).name
  const button = pickerButton(
    label,
    [span('', name), symbol('down')],
    (anchor) => editSend(anchor, m),
    'key send-origin'
  )
  button.dataset.feed = m.id
  button.title += ' · Hold or M to hear the send · → return'
  listenOnHold(button)
  return button
}

export function sendActions(m) {
  const s = editor.session
  const b = part(m.id)
  const lane = get(m.to)
  const mute = val(m, 'on')
  const scope = s.scopeFor(m) ? ' · ' + strokeLabel(s) : ''
  const both = b.pad ? ' · both strokes' : ''
  const canMove = groups.available(s.p, b, m).length || groups.returnSlots(s.p) >= 1
  const who = sendName(m)
  const items = [
    soloAction(m),
    cmd(s.monitor === m.id ? 'Stop listening' : 'Listen before ' + lane.name, () => listen(m.id)),
    cmd((mute ? 'Mute' : 'Enable') + ' send' + scope, () => s.update(m, 'on', mute ? 0 : 1)),
    cmd('Input · ' + (sourceName(m) || 'Part out') + both, (anchor) => editSend(anchor, m)),
    cmd('Open ' + who, () => openSender(m)),
    cmd('Open ' + lane.name, () => visitSend(m, false))
  ]
  if (canMove) items.push(cmd('Move send to…' + both, (anchor) => editSend(anchor, m, 'to')))
  items.push(cmd('Remove send' + both, () => s.edit('Remove send', (p) => remove(p, m))))
  return items
}

export function sendLink(m, back = false) {
  const lane = get(m.to)
  const name = sendName(m)
  const owner = part(m.id)
  const source = sourceName(m, owner.sources.length === 1)
  const link = short(
    back ? 'Open ' + name : name + ' · Send to ' + lane.name,
    back
      ? span('send-name', sendName(m, true))
      : [span('send-arrow', '↗'), span('send-name', lane.name)],
    () => visitSend(m, back),
    'node-button send-link'
  )
  link.dataset.feed = m.id
  // Keep the send as the edit target. The two names listen on opposite sides of the FX.
  if (!back) link.dataset.listen = lane.id
  link.title += back ? ' · Hold or M to hear the send' : ' · Hold or M to hear the shared return'
  listenOnHold(link)
  const label = !back && editSendButton(m, source || 'Send')
  if (back) link.append(pathMeter(m))
  else {
    label.append(pathMeter(m))
    link.append(pathMeter(lane))
  }

  const level = number(m, 'level')
  const assigned = editor.session.targets.has(address(m, 'level'))
  const mod = assigned && inputButton(m, 'level', level, 'Level').button
  if (mod) mod.classList.add('send-control')
  const line = row('inline-send', row('send-path', label, link), row('send-amount', mod, level))
  return live(line, () => link.classList.toggle('bypassed', !val(m, 'on')))
}
