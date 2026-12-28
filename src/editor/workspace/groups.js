import { inputPorts, openPort, portName } from './ports.js'
import { menu } from '../fabric/controls.js'
import { symbol } from '../fabric/symbols.js'
import { bandName, separated } from '../model/outlets.js'
import { cmd, row, short, span } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { groups } from '../model/groups.js'
import { afterSources } from '../model/patch.js'
import { hasLevel } from '../model/assignment.js'
import { live } from './live.js'
import { insert, remove } from '../model/compose.js'
import { editor, get, partName, part, strokeLabel, val } from './context.js'
import { exchangeChoice } from '../model/choices.js'
import { scoped } from './commands.js'
import { audibleItem, moduleMenu } from './module_items.js'
import { editGroup } from './group_picker.js'
import { say } from './messages.js'
import { open } from './navigation.js'
import { listen } from './listening.js'

function shortName(b) {
  if (!b.pad) return b.name
  const layers = editor.session.p.parts.filter((part) => part.pad === b.pad)
  return layers.length === 1 ? get(b.pad).name : b.name
}

function sourceName(list) {
  if (!list.length) return 'No input'
  const names = list.map((port) => port.name)
  const summary = names.join(' + ')
  return names.length === 1 || summary.length <= 20 ? summary : names[0] + ' +' + (list.length - 1)
}

function outputAction(parts) {
  const s = editor.session
  const targets = new Set(parts.map((b) => groups.destination(s.p, b)))
  const current = targets.size > 1 ? 'Mixed' : [...targets][0]?.name || 'Direct'
  const scope = s.local ? ' · both strokes' : ''
  return cmd('Output · ' + current + scope, (anchor) => {
    const items = [undefined, ...groups.lanes(s.p)].map((lane) => {
      const target = lane?.name || 'Direct'
      const same = targets.size === 1 && targets.has(lane)
      return cmd(
        lane && parts.some((b) => groups.feed(b, lane)) ? target + ' · replace send' : target,
        () => {
          if (!same) s.edit('Route to ' + target, (p) => groups.assign(p, parts, lane))
          if (lane) open(lane.id)
        },
        same ? 'check' : ''
      )
    })
    if (groups.canAdd(s.p))
      items.push(cmd('New group…', () => editGroup(null, { selection: parts })))
    openCommands(anchor, 'Output', items)
  })
}

function sendTo(parts, lane, room = false) {
  const s = editor.session
  try {
    const send = s.edit(room ? 'Add Room send' : 'Send to ' + lane.name, (p) => {
      if (room) {
        lane = groups.add(p, [], 'Space')
        insert(p, lane, 'room', { mix: 100 })
      }
      let first
      for (const b of parts) {
        if (b.output === lane.id) continue
        let wire = groups.feed(b, lane)
        if (!wire) wire = s.localize(groups.send(p, b, lane), b.pad)
        first ??= wire
      }
      return first
    })
    open(send.id)
  } catch (error) {
    say(error.message)
  }
}

function sendAction(parts) {
  const { session: s } = editor
  const p = s.p
  const local = s.local && parts.some((b) => s.applies(b))
  const suffix = local ? ' · ' + strokeLabel(s) : ''
  return cmd('Send to…' + suffix, (anchor) => {
    const items = []
    for (const lane of groups.targets(p)) {
      const available = parts.filter((b) => b.output !== lane.id)
      if (!available.length) continue
      const current = available.every((b) => groups.feed(b, lane))
      items.push(
        cmd(
          lane.name,
          () => {
            if (current) open(groups.feed(available[0], lane).id)
            else sendTo(available, lane)
          },
          current ? 'check' : ''
        )
      )
    }
    if (groups.canAdd(p, 1)) items.push(cmd('New Room', () => sendTo(parts, null, true)))
    if (groups.canAdd(p))
      items.push(
        cmd(local ? 'New group… · both strokes' : 'New group…', () =>
          editGroup(null, { copies: parts })
        )
      )
    if (items.length) openCommands(anchor, 'Send to', items)
    else say('No free groups')
  })
}

function removeSend(m) {
  editor.session.edit('Remove send', (p) => remove(p, m))
}

function sendActions(m) {
  const s = editor.session
  const b = part(m.id)
  const lane = get(m.to)
  const mute = val(m, 'on')
  const scope = s.scopeFor(m) ? ' · ' + strokeLabel(s) : ''
  const both = b.pad ? ' · both strokes' : ''
  const other = groups.available(s.p, b)
  const items = [
    cmd(s.monitor === m.id ? 'Stop listening' : 'Listen · ' + b.name + ' → ' + lane.name, () =>
      listen(m.id)
    ),
    cmd((mute ? 'Mute' : 'Enable') + ' send' + scope, () => s.update(m, 'on', mute ? 0 : 1)),
    cmd('Open ' + partName(b), () => open(b.amp.id)),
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
  items.push(cmd('Remove send' + both, () => removeSend(m)))
  return items
}

function savedInput(lane, sources) {
  const options = () => {
    const restore = sources.map(({ node, saved }) => {
      const name = 'Restore ' + portName(saved, true)
      return audibleItem(name, () => exchangeChoice(editor.session, node, saved.kind))
    })
    return [...scoped(restore, false), cmd('Choose inputs…', () => editGroup(lane))]
  }
  const button = moduleMenu(
    'Inputs to ' + lane.name,
    options,
    'No input',
    'group-input saved-input',
    'clock'
  )
  button.title = sources.map(({ saved }) => 'Restore ' + portName(saved, true)).join('\n')
  return button
}

function groupInput(lane) {
  const owner = groups.parent(editor.session.p, lane)
  const members = inputPorts(owner).filter((port) => port.output === lane.id)
  if (!owner.sources) for (const port of members) port.name = shortName(port.node)
  const sent = groups.senders(owner, lane)
  if (owner.sources && !members.length) {
    const saved = groups.savedBands(owner, lane)
    if (saved.length) return savedInput(lane, saved)
  }
  const edit = short(
    'Inputs to ' + lane.name,
    members.length
      ? sourceName(members)
      : sent.length
        ? sent.length + (sent.length === 1 ? ' send' : ' sends')
        : 'No input',
    () => editGroup(lane),
    members.length ? 'group-input' : 'group-input sends-only'
  )
  edit.title =
    [
      ...members.map((port) => (owner.sources ? port.name : partName(port.node))),
      ...sent.map((b) => partName(b) + ' (send)')
    ].join(' + ') || (owner.sources ? 'Choose sources' : 'Choose parts')
  return edit
}

function directInputs(owner = editor.session.p) {
  const parts = inputPorts(owner).filter((port) => !port.output)
  if (!parts.length) return null
  const buttons = parts.map(({ node: b, name, band }) =>
    short(
      'Open ' + (owner.sources ? name : partName(b)),
      owner.sources ? name : shortName(b),
      () => (owner.sources ? openPort(b, band) : open(editor.session.editorFor(b))),
      'node-button'
    )
  )
  const line = row('return-strip direct-parts', span('straight', 'Direct'), buttons)
  if (!owner.sources) return line
  return live(line, (n) => {
    for (const [i, button] of buttons.entries())
      button.hidden = !hasLevel(editor.session, parts[i].node)
    n.hidden = buttons.every((button) => button.hidden)
  })
}

export function sourceOutputs(m, b) {
  const current = groups.destination(b, m)
  const output = current?.name || afterSources(b).name
  const route = (lane) => {
    editor.session.edit('Route ' + m.name, () => groups.assign(b, [m], lane))
  }
  const options = [undefined, ...groups.lanes(b)].map((lane) => ({
    ...cmd(lane?.name || 'Direct to ' + afterSources(b).name, () => route(lane)),
    current: lane === current
  }))
  if (current) options.unshift(cmd('Open ' + current.name, () => open(current.id)))
  if (groups.canAdd(b))
    options.push(cmd('New path…', () => editGroup(null, { selection: [m], part: b })))
  return { current, output, options }
}

export function bandOutputs(m, b = part(m.id)) {
  const s = editor.session
  const primary = groups.destination(b, m)
  const isolated = separated(m)
  const current = isolated ? groups.bandTarget(b, m) : primary
  const title = bandName(m)
  const output = current?.name || afterSources(b).name
  const options = []
  const route = (lane) => s.edit('Route ' + title, () => groups.assignBand(b, m, lane))
  if (current && isolated) options.push(cmd('Open ' + current.name, () => open(current.id)))
  if (groups.canAdd(b))
    options.push(
      cmd('New path for ' + title, () => {
        const path = s.edit('Route ' + title, (p) => groups.addBand(p, b, m))
        if (s.monitor === m.id) listen('')
        open(path.id)
      })
    )
  for (const lane of [undefined, ...groups.lanes(b)]) {
    const target = lane?.name || afterSources(b).name
    const label = lane === primary ? 'Together → ' + target : lane?.name || 'Direct to ' + target
    options.push({ ...cmd(label, () => route(lane)), current: lane === current })
  }
  return { title, output, options }
}

export function bandRoute(m, compact = false) {
  const { title, output, options } = bandOutputs(m)
  const label = title + ' → ' + output
  const btn = menu(
    portName(m, true) + ' output',
    options,
    compact && !separated(m) ? title : label,
    'key band-route'
  )
  btn.append(symbol('down'))
  btn.title = label
  return btn
}

export { outputAction, sendAction, sendActions, groupInput, directInputs }
