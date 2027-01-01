import { chain } from '../model/chain.js'
import { inputPorts, openPort, portLink, portName } from './ports.js'
import { menu } from '../fabric/controls.js'
import { symbol } from '../fabric/symbols.js'
import { bandName, separated } from '../model/outlets.js'
import { cmd, icon, row, short, span } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { groups } from '../model/groups.js'
import { afterSources } from '../model/patch.js'
import { hasLevel } from '../model/assignment.js'
import { live } from './live.js'
import { sendAction, sendLink, openSender } from './sends.js'
import { editor, get, partName, part, sendName } from './context.js'
import { exchangeChoice } from '../model/choices.js'
import { scoped } from './commands.js'
import { audibleItem } from './audition.js'
import { moduleMenu } from './module_items.js'
import { editGroup } from './group_picker.js'
import { open } from './navigation.js'
import { listen } from './listening.js'

function shortName(b) {
  if (!b.pad) return b.name
  const layers = editor.session.p.parts.filter((part) => part.pad === b.pad)
  return layers.length === 1 ? get(b.pad).name : b.name
}

export function groupSources(owner, lane) {
  const members = inputPorts(owner).filter((port) => port.output === lane.id)
  const sent = groups.connections(owner, lane)
  const names = members.map((port) => (owner.sources ? port.name : shortName(port.node)))
  if (sent.length) names.push(sent.length === 1 ? '1 send' : sent.length + ' sends')
  const summary = names.join(' + ') || 'No input'
  const count = members.length + sent.length
  const name = summary.length > 20 && names.length > 1 ? names[0] + ' +' + (count - 1) : summary
  return { members, sent, name }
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

function openMember(owner, { node, band }) {
  if (owner.sources) openPort(node, band)
  else open(editor.session.editorFor(node))
}

export function inputActions(owner, { members, sent }) {
  const routes = members.map((member) =>
    cmd('Open ' + (owner.sources ? member.name : partName(member.node)), () =>
      openMember(owner, member)
    )
  )
  for (const send of sent) routes.push(cmd('From ' + sendName(send), () => openSender(send)))
  return routes
}

function groupInput(lane) {
  const owner = groups.parent(editor.session.p, lane)
  const { members, sent, name } = groupSources(owner, lane)
  if (owner.sources && !members.length) {
    const saved = groups.savedBands(owner, lane)
    if (saved.length) return savedInput(lane, saved)
  }
  const label = 'Inputs to ' + lane.name
  const edit = () => editGroup(lane)
  if (!members.length && !sent.length) {
    const empty = short(label, name, edit, 'group-input sends-only')
    empty.title = owner.sources ? 'Choose sources' : 'Choose parts'
    return empty
  }

  const choices = inputActions(owner, { members, sent })
  const style = members.length ? 'group-input' : 'group-input sends-only'
  const jump =
    choices.length === 1
      ? short(choices[0].name, name, choices[0].action, style)
      : menu('Go to input of ' + lane.name, choices, name, style)
  if (owner.sources && choices.length === 1) {
    const [{ node, band }] = members
    portLink(jump, node, band)
  }
  const change = icon(label, 'down', edit, 'change-input')
  const link = row('input-link', jump, change)
  link.dataset.lane = lane.id
  return link
}

export function returnInput(lane) {
  const p = editor.session.p
  const sends = groups.connections(p, lane)
  const main = groups.members(p, lane)
  if (main.length || sends.length !== 1) {
    const line = row('return-input', span('straight', 'From'), groupInput(lane))
    if (sends.length)
      line.append(short('Show sends to ' + lane.name, 'Levels', () => open(lane.id), 'key'))
    return line
  }
  return row(
    'return-input',
    span('straight', 'From'),
    sendLink(sends[0], true),
    short('Inputs to ' + lane.name, 'Inputs', () => editGroup(lane), 'key')
  )
}

function directInputs(owner = editor.session.p) {
  const parts = inputPorts(owner).filter((port) => !port.output)
  if (!parts.length) return null
  const buttons = parts.map((port) => {
    const button = short(
      'Open ' + (owner.sources ? port.name : partName(port.node)),
      owner.sources ? port.name : shortName(port.node),
      () => openMember(owner, port),
      'node-button'
    )
    return owner.sources ? portLink(button, port.node, port.band) : button
  })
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
  const path = current && chain.sourceLanes(editor.session.p, b)?.has(current)
  const output = path
    ? (current.fx[0] ?? afterSources(b)).name
    : current?.name || afterSources(b).name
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
  const source = { from: m.id }
  if (separated(m)) source.outlet = 'rest'
  options.push(sendAction([b], source))
  return { current, output, options }
}

export function bandOutputs(m, b = part(m.id)) {
  const s = editor.session
  const primary = groups.destination(b, m)
  const isolated = separated(m)
  const current = isolated ? groups.destination(b, m, 'band') : primary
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
  options.push(sendAction([b], { from: m.id, outlet: 'band' }))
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

export { outputAction, groupInput, directInputs }
