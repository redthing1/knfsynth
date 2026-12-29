import { cmd, row, short, span } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { remove } from '../model/compose.js'
import { groups } from '../model/groups.js'
import { editor, get, partName, part, strokeLabel, val, sendName, sourceName } from './context.js'
import { number } from './controls.js'
import { chooseSend } from './send_picker.js'
import { pickerButton } from './module_picker.js'
import { listen } from './listening.js'
import { openPort, sendInputs } from './ports.js'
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

function changeInput(send, source) {
  editor.session.edit('Change send input', () => {
    delete send.from
    delete send.outlet
    Object.assign(send, source)
  })
  open(send.id)
}

function inputChoices(b, send, lane) {
  const items = []
  for (const { input, name, hint } of sendInputs(b)) {
    const current = groups.feed(b, lane, input)
    if ((current && current !== send) || (!input.from && lane.id === b.output)) continue
    items.push({ ...cmd(name, () => changeInput(send, input)), hint, current: !!current })
  }
  return items
}

export function sendActions(m) {
  const s = editor.session
  const b = part(m.id)
  const lane = get(m.to)
  const mute = val(m, 'on')
  const scope = s.scopeFor(m) ? ' · ' + strokeLabel(s) : ''
  const both = b.pad ? ' · both strokes' : ''
  const other = groups.available(s.p, b, m)
  const who = sendName(m)
  const items = [
    cmd(s.monitor === m.id ? 'Stop listening' : 'Listen · ' + who + ' → ' + lane.name, () =>
      listen(m.id)
    ),
    cmd((mute ? 'Mute' : 'Enable') + ' send' + scope, () => s.update(m, 'on', mute ? 0 : 1)),
    cmd('Input · ' + (sourceName(m) || 'Part out') + both, (anchor) =>
      openCommands(anchor, 'Send from', inputChoices(b, m, lane))
    ),
    cmd('Open ' + who, () => openSender(m)),
    cmd('Open ' + lane.name, () => open(m.id))
  ]
  if (other.length)
    items.push(
      cmd('Move send to…' + both, (anchor) => {
        const choices = other.map((to) =>
          cmd(to.name, () => {
            s.edit('Move send', (p) => groups.move(p, b, m, to))
            open(m.id)
          })
        )
        openCommands(anchor, 'Move send to', choices)
      })
    )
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
  const single = m.from && part(m.id).sources.length === 1
  const label = !back && span('send-origin', sourceName(m, single) || 'Send')
  if (label) label.title = name
  const line = row('inline-send', label, link, number(m, 'level'))
  return live(line, () => link.classList.toggle('bypassed', !val(m, 'on')))
}
