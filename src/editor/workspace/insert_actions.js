import { groupSources, inputActions } from './groups.js'
import { cmd, short, span } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { chain } from '../model/chain.js'
import { moveChoice } from '../model/choices.js'
import { groups } from '../model/groups.js'
import { clean, remove } from '../model/compose.js'
import { audibleItem } from './audition.js'
import { captureBalance } from './strip.js'
import { editGroup } from './group_picker.js'
import { changeOrder, rename } from './commands.js'
import { editor, part, strokeLabel, outputName } from './context.js'
import { chooseFx, chooseMove, divisionOptions } from './insert_picker.js'
import { pickerButton } from './module_picker.js'
import { listen } from './listening.js'
import { say } from './messages.js'
import { copyModule, pasteDrawing } from './module_items.js'
import { open } from './navigation.js'
import { chooseTaps, hasTapPatterns, tapTitle } from './tap_picker.js'

function edit(name, change) {
  try {
    const next = editor.session.edit(name, change)
    if (next) open(next.id)
  } catch (error) {
    say(error.message)
  }
}

function freeSlots(b) {
  return chain.freeSlots(editor.session.p, b)
}

function limit(button, room) {
  if (room <= 0) {
    button.disabled = true
    button.title = 'No free inserts'
  }
  return button
}

function insertButton(owner, { name, index, text, band, source, pin } = {}) {
  const branch = owner?.kind === 'parallel'
  const parent = part(owner?.id)
  const room = freeSlots(parent) - chain.extraSlots(owner, parent)
  const label =
    name ||
    (branch ? 'Add branch to ' + owner.name : 'Insert into ' + (owner?.name || 'shared output'))
  const caption = text || (branch ? '+ Branch' : '+ FX')
  const place = { owner, index, band, source, pin }
  const show = (anchor) => chooseFx(anchor, place, parent, room)
  const button = pickerButton(label, caption, show, 'key add-insert')
  if (branch) button.dataset.newLane = owner.id
  if (index != null || (!branch && !parent?.sources.includes(owner))) {
    if (source) button.dataset.modSource = source.id
    if (pin) button.dataset.modPin = pin.id
    button.dataset.insertGap = index ?? chain.orderAt(editor.session.p, place).length
    button.dataset.owner = owner?.id || ''
  }
  return limit(button, room + Number(branch))
}

// an arrow, a drop target and a listening point all refer to the same gap.
export function insertGap(owner, index, next, source) {
  const path = source ? source.name + ' · Mod FX' : owner?.name || 'Shared'
  const action = next ? 'Insert before ' + next.name : 'Insert at end'
  const name = action + ' on ' + path + ' · M to listen'
  const gap = insertButton(owner, { index, name, text: '›', source })
  gap.classList.add('path-gap')
  gap.replaceChildren()
  gap.dataset.listen = (next || owner).id
  if (next) gap.dataset.band = 'input'
  return gap
}

export function modInsert(source, { text = '+ Mod FX', index, plug } = {}) {
  return insertButton(part(source.id), {
    source,
    text,
    index,
    pin: plug?.modTap != null ? plug : null,
    name: 'Process modulation from ' + source.name
  })
}

export function sourceEffect(m, { port, name, describe } = {}) {
  const lane = groups.destination(part(m.id), m, port)
  const caption = lane?.name || outputName(m, port, true)
  return insertButton(lane || m, {
    band: port === 'band' && !lane,
    name: 'Process ' + (name || outputName(m, port)) + ' before amp',
    text: describe && span('fx-caption', '+ FX · ' + caption)
  })
}

export function bandEffect(m, name) {
  return sourceEffect(m, { port: 'band', name })
}

function addPathButton(stage) {
  if (stage.kind === 'groups') {
    const b = part(stage.id)
    const later = !b && groups.mixer(editor.session.p) !== stage
    return limit(
      short(
        b ? 'Group sources' : later ? 'New return' : 'New output group',
        b ? '+ Source path' : later ? '+ Return' : '+ Group',
        () => editGroup(null, { part: b, stage })
      ),
      freeSlots(b)
    )
  }
  return insertButton(stage)
}

function moveCommand(name, node, path) {
  return audibleItem(
    name,
    () => moveChoice(editor.session, node, path),
    (m) => m && open(m.id)
  )
}

export function flatten(stage, keep = stage.lanes) {
  edit('Remove ' + stage.name + ' mixer', (p) => {
    const location = chain.locate(p, stage)
    const [first] = chain.flatten(p, stage, keep)
    clean(p)
    return first || location.through.at(-1)?.stage || location.part?.amp || p.main
  })
}

function laneActions(lane) {
  const { session: s } = editor
  const stage = chain.locate(s.p, lane).stage
  const list = [
    cmd(s.monitor === lane.id ? 'Stop listening' : 'Listen · ' + lane.name, () => listen(lane.id)),
    cmd('Rename', () => rename(lane)),
    ...changeOrder(stage.lanes, lane)
  ]
  if (stage.kind === 'groups') {
    list.push(cmd('Edit inputs…', () => editGroup(lane)))
    const owner = groups.parent(s.p, lane)
    list.push(...inputActions(owner, groupSources(owner, lane)))
    list.push(
      cmd('Remove ' + lane.name + (groups.later(owner, lane) ? '' : ' · route to Direct'), () =>
        edit('Remove ' + lane.name, (p) => {
          remove(p, lane)
          return (
            (stage.lanes.length && stage) || groups.mixer(owner) || owner.amp || p.bus[0] || p.main
          )
        })
      )
    )
    return list
  }
  list.push(cmd('Keep only ' + lane.name + ' in series', () => flatten(stage, [lane])))
  if (stage.lanes.length > 2)
    list.push(
      cmd('Remove ' + lane.name, () =>
        edit('Remove ' + lane.name, (p) => {
          stage.lanes.splice(stage.lanes.indexOf(lane), 1)
          clean(p)
          return stage
        })
      )
    )
  return list
}

export function splitSeries(first, count) {
  edit('Run in parallel', (p) => chain.split(p, first, count))
}

function placementActions(node, place, room) {
  const { order, index, through, part } = place
  const owner = through.at(-1)?.lane || part
  const gap = (name, at) =>
    cmd(name + '…', (anchor) =>
      chooseFx(anchor, { owner, source: place.source, index: at }, part, room)
    )
  const add = []
  if (room) {
    add.push(gap('Insert before', index), gap('Insert after', index + 1))
    if (node.kind === 'parallel')
      add.push(cmd('Add branch…', (anchor) => chooseFx(anchor, { owner: node }, part, room - 1)))
  }
  if (place.source || node.kind === 'amp' || room < chain.splitSlots) return add
  if (!chain.isMixer(node)) {
    for (const i of [index - 1, index + 1]) {
      const other = order[i]
      if (!other || !chain.isInsert(other) || chain.isMixer(other)) continue
      const both = editor.session.local && part ? ' · both strokes' : ''
      add.push({
        ...cmd('Parallel with ' + other.name + both, () =>
          splitSeries(order[Math.min(i, index)], 2)
        ),
        hint: '50 / 50'
      })
    }
  }
  add.push(
    cmd('Split input…', (anchor) => {
      const scope = editor.session.scopeFor(node)
      openCommands(anchor, 'Send to ' + node.name, [
        { ...cmd('Dry branch', () => splitSeries(node, 1)), hint: '100 / 0' },
        ...divisionOptions((pair) =>
          edit('Split ' + node.name, (p) => chain.isolate(p, node, pair, scope))
        )
      ])
    })
  )
  return add
}

function orderActions(node, { through, part, source, index, order }) {
  const owner = through.at(-1)?.lane || part
  const move = (name, delta) => moveCommand(name, node, { owner, source, index: index + delta })
  const list = []
  const previous = order[index - 1]
  const next = order[index + 1]
  if (previous && previous.kind !== 'groups') list.push(move('Move before ' + previous.name, -1))
  if (next) list.push(move('Move after ' + next.name, 1))
  return list
}

function insertActions(node) {
  const s = editor.session
  const place = chain.locate(s.p, node)
  if (node.kind === 'groups') {
    const list = [cmd('Capture balance as macro', () => captureBalance(node))]
    if (groups.canAdd(place.part || s.p, node)) {
      const label = place.part ? 'Group sources…' : place.index ? 'New return…' : 'New group…'
      list.unshift(cmd(label, () => editGroup(null, { part: place.part, stage: node })))
    }
    return list
  }
  const list = orderActions(node, place)
  const paths = chain.movePaths(s.p, node, place, s.local)
  if (paths.length > 1 || list.length)
    list.push(cmd('Move to…', (anchor) => chooseMove(anchor, node, paths)))
  if (node.kind !== 'amp') {
    list.unshift(copyModule(node, place.part), ...pasteDrawing(node))
    if (node.kind === 'echo' && hasTapPatterns(s, node))
      list.push(cmd(tapTitle + '…', (anchor) => chooseTaps(anchor, node)))
  }
  const room = freeSlots(place.part)
  const placement = placementActions(node, place, room)
  if (placement.length) placement[0].separate = true
  list.push(...placement)
  if (node.kind === 'amp') return list
  if (node.kind === 'parallel') {
    list.push(cmd('Capture balance as macro', () => captureBalance(node)))
    list.push(cmd('Put all paths in series', () => flatten(node)))
  }

  const output = !place.part && s.recentPart
  if (chain.fits(s.p, output, node)) {
    const source = s.local && !output ? ' · ' + strokeLabel(s) : ''
    const label = output ? 'Move to ' + output.name : 'Move to shared output' + source
    list.push(moveCommand(label, node, { owner: output || undefined }))
  }
  return list
}

export { insertButton, addPathButton, laneActions, insertActions }
