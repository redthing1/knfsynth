import { cmd, row, short, span } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { groups } from '../model/groups.js'
import { insert, remove } from '../model/compose.js'
import { editor, get, partName, part, strokeLabel, val } from './context.js'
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
  const names = list.map(shortName)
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
    if (groups.canAdd(s.p)) items.push(cmd('New group…', () => editGroup(null, parts)))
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
    for (const lane of groups.lanes(p)) {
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
        cmd(local ? 'New group… · both strokes' : 'New group…', () => editGroup(null, [], parts))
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

function groupInput(lane) {
  const owner = groups.parent(editor.session.p, lane)
  const members = groups.members(owner, lane)
  const sent = groups.senders(owner, lane)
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
      ...members.map((m) => (owner.sources ? m.name : partName(m))),
      ...sent.map((b) => partName(b) + ' (send)')
    ].join(' + ') || (owner.sources ? 'Choose sources' : 'Choose parts')
  return edit
}

function directInputs(owner = editor.session.p) {
  const parts = groups.members(owner)
  if (!parts.length) return null
  return row(
    'return-strip direct-parts',
    span('straight', 'Direct'),
    parts.map((b) =>
      short(
        'Open ' + (owner.sources ? b.name : partName(b)),
        shortName(b),
        () => open(owner.sources ? b.id : editor.session.editorFor(b)),
        'node-button'
      )
    )
  )
}

export function sourceOutputs(m, b) {
  const current = groups.destination(b, m)
  const output = current?.name || b.amp.name
  const route = (lane) => {
    editor.session.edit('Route ' + m.name, () => groups.assign(b, [m], lane))
  }
  const options = [undefined, ...groups.lanes(b)].map((lane) => ({
    ...cmd(lane?.name || 'Direct to ' + b.amp.name, () => route(lane)),
    current: lane === current
  }))
  if (current) options.unshift(cmd('Open ' + current.name, () => open(current.id)))
  if (groups.canAdd(b)) options.push(cmd('New path…', () => editGroup(null, [m], [], b)))
  return { current, output, options }
}

export { outputAction, sendAction, sendActions, groupInput, directInputs }
