import { labels, stereoEffects } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, row, short, span } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { remove } from '../model/compose.js'
import { groups } from '../model/groups.js'
import { outletName, bandName, restName } from '../model/outlets.js'
import { editor, get, partName, part, strokeLabel, val, sendName } from './context.js'
import { number } from './controls.js'
import { editGroup } from './group_picker.js'
import { listen } from './listening.js'
import { sendPorts } from './ports.js'
import { live } from './live.js'
import { say } from './messages.js'
import { open } from './navigation.js'

function sourceName(send) {
  return send.from ? outletName(get(send.from), send.outlet) : ''
}

export function openSender(send) {
  open(send.from || part(send.id).amp.id)
}

function connect(parts, origin, lane, kind) {
  const s = editor.session
  try {
    const name = lane ? 'Send to ' + lane.name : 'Add ' + labels[kind] + ' send'
    const send = s.edit(name, (p) => {
      const target = lane || groups.addReturn(p, labels[kind] + ' return', [], kind)
      let first
      for (const b of parts) {
        const wire =
          groups.feed(b, target, origin) || s.localize(groups.send(p, b, target, origin), b.pad)
        first ??= wire
      }
      return first
    })
    open(kind ? get(send.to).fx[0].id : send.id)
  } catch (error) {
    say(error.message)
  }
}

function destinations(parts, origin) {
  const s = editor.session
  const p = s.p
  const items = []
  for (const lane of groups.targets(p)) {
    const available = parts.filter((b) => origin.from || b.output !== lane.id)
    if (!available.length) continue
    const current = available.every((b) => groups.feed(b, lane, origin))
    items.push(
      cmd(
        lane.name,
        () => {
          if (current) open(groups.feed(available[0], lane, origin).id)
          else connect(available, origin, lane)
        },
        current ? 'check' : ''
      )
    )
  }
  const end = groups.returnStage(p)
  if (groups.canAdd(p, 1, end))
    for (const kind of stereoEffects)
      items.push(cmd('New ' + labels[kind], () => connect(parts, origin, null, kind)))
  if (groups.canAdd(p, 0, end)) {
    const options = origin.from ? { taps: [{ part: parts[0], input: origin }] } : { copies: parts }
    items.push(cmd('New return…', () => editGroup(null, { ...options, end: true })))
  }
  return items
}

export function sendAction(parts, origin = {}) {
  const s = editor.session
  const local = s.local && parts.some((b) => s.applies(b))
  const what = sourceName(origin)
  const label = 'Send ' + (what ? what + ' ' : '') + 'to…' + (local ? ' · ' + strokeLabel(s) : '')
  return cmd(label, (anchor) => {
    const items = destinations(parts, origin)
    if (items.length) openCommands(anchor, label, items)
    else say('No free returns')
  })
}

export function sendButton(b) {
  return menu('Send from ' + partName(b), () => destinations([b], {}), '+ Send')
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
  function add(input) {
    const current = groups.feed(b, lane, input)
    if ((current && current !== send) || (!input.from && lane.id === b.output)) return
    const name = sourceName(input) || partName(b)
    items.push(cmd(name, () => changeInput(send, input), current ? 'check' : ''))
  }
  add({})
  for (const { input } of sendPorts(b)) add(input)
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
    cmd('Input · ' + (sourceName(m) || partName(b)) + both, (anchor) =>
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
  const source = m.from && get(m.from)
  const single = source && part(m.id).sources.length === 1
  const title =
    single && m.outlet ? (m.outlet === 'band' ? bandName(source) : restName(source)) : sourceName(m)
  const label = !back && span('send-origin', title || 'Send')
  if (label) label.title = name
  const line = row('inline-send', label, link, number(m, 'level'))
  return live(line, () => link.classList.toggle('bypassed', !val(m, 'on')))
}
