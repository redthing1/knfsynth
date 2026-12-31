import { cmd, row, short, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { remove } from '../model/compose.js'
import { groups } from '../model/groups.js'
import { editor, get, partName, part, strokeLabel, val, sendName, sourceName } from './context.js'
import { number } from './controls.js'
import { chooseSend, editSend } from './send_picker.js'
import { pickerButton } from './module_picker.js'
import { listen } from './listening.js'
import { openPort } from './ports.js'
import { live } from './live.js'
import { open } from './navigation.js'

export function openSender(send) {
  const source = groups.origin(part(send.id), send)
  openPort(source, send.outlet === 'band')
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
  button.title += ' · M to hear the send'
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
    cmd(s.monitor === m.id ? 'Stop listening' : 'Listen · ' + who + ' → ' + lane.name, () =>
      listen(m.id)
    ),
    cmd((mute ? 'Mute' : 'Enable') + ' send' + scope, () => s.update(m, 'on', mute ? 0 : 1)),
    cmd('Input · ' + (sourceName(m) || 'Part out') + both, (anchor) => editSend(anchor, m)),
    cmd('Open ' + who, () => openSender(m)),
    cmd('Open ' + lane.name, () => open(m.id))
  ]
  if (canMove) items.push(cmd('Move send to…' + both, (anchor) => editSend(anchor, m, 'to')))
  items.push(cmd('Remove send' + both, () => s.edit('Remove send', (p) => remove(p, m))))
  return items
}

export function sendLink(m, back = false) {
  const lane = get(m.to)
  const name = sendName(m)
  const link = short(
    back ? 'Open ' + name : name + ' · Send to ' + lane.name,
    back ? name : lane.name,
    () => (back ? openSender(m) : open(m.id)),
    'node-button send-link'
  )
  link.dataset.feed = m.id
  // Keep the send as the edit target. The two names listen on opposite sides of the FX.
  if (!back) link.dataset.listen = lane.id
  link.title += back ? ' · M to hear the send' : ' · M to hear the return'
  const single = m.from && part(m.id).sources.length === 1
  const label = !back && editSendButton(m, sourceName(m, single) || 'Send')
  const line = row('inline-send', label, link, number(m, 'level'))
  return live(line, () => link.classList.toggle('bypassed', !val(m, 'on')))
}
