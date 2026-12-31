import { groupSources, inputActions } from './groups.js'
import { cmd, short, span } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { chain } from '../model/chain.js'
import { moveChoice } from '../model/choices.js'
import { setTap } from '../model/mod_path.js'
import { groups } from '../model/groups.js'
import { clean, remove } from '../model/compose.js'
import { acceptChoice } from './audition.js'
import { captureBalance } from './strip.js'
import { editGroup } from './group_picker.js'
import { changeOrder, rename } from './commands.js'
import { editor, get, part, strokeLabel, outputName } from './context.js'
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

function moveInsert(node, target, at, pin) {
  edit('Move ' + node.name, (p) => {
    const moved = chain.move(p, node, target, at, editor.session.local)
    if (pin) setTap(pin, node.id)
    return moved
  })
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

function orderActions(node, { fx, index, order }) {
  const list = []
  const previous = order[index - 1]
  const next = order[index + 1]
  if (previous && previous.kind !== 'groups')
    list.push(cmd('Move before ' + previous.name, () => moveInsert(node, fx, index - 1)))
  if (next) list.push(cmd('Move after ' + next.name, () => moveInsert(node, fx, index + 2)))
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
  if (node.kind !== 'amp') {
    const paths = chain.movePaths(s.p, node, place, s.local)
    if (paths.length > 1 || list.length)
      list.push(cmd('Move to…', (anchor) => chooseMove(anchor, node, paths)))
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
    list.push(cmd(label, () => moveInsert(node, output ? output.fx : s.p.bus)))
  }
  return list
}

function moveLabel(node, owner, fx, index, driver) {
  const name = driver ? driver.name + ' · Mod FX' : owner?.name || 'Shared'
  const before = fx[index],
    after = fx[index - 1]
  if (after?.kind === 'parallel') return node.name + ' → After ' + after.name + ' joins'
  if (before?.kind === 'parallel') return node.name + ' → Before ' + before.name + ' splits'
  const gap = before ? ' · Before ' + before.name : after ? ' · After ' + after.name : ''
  return node.name + ' → ' + name + gap
}

function afterAnchor(spot, here, node, pointer) {
  if (spot.dataset.join) return spot.dataset.side === 'after'
  // on a neighbouring panel only a swap would change the order.
  if (spot.dataset.module) {
    if (here.order[here.index - 1] === node) return true
    if (here.order[here.index + 1] === node) return false
  }
  const rect = spot.getBoundingClientRect()
  return pointer.clientX >= rect.left + rect.width / 2
}

function insertDrop(node, target, pointer) {
  const hit = target?.closest(
    '[data-insert],[data-insert-gap],[data-lane],[data-new-lane],[data-join],[data-part],.module[data-module]'
  )
  if (!hit) return
  // releasing on the row and on its add button uses the same gap.
  const spot = hit.insertTarget || hit
  const keys = spot.dataset
  // a full chain can still move one of its processors into this gap.
  if (spot.disabled && keys.insertGap == null) return
  const { session: s } = editor
  const p = s.p
  const source = part(node.id)
  if (keys.newLane) {
    const stage = get(keys.newLane)
    const path = chain.branchTarget(p, node, stage, s.local)
    if (!path) return
    const stroke = source?.pad && s.local && !part(stage.id) ? ' · ' + strokeLabel(s) : ''
    const choice = moveChoice(s, node, path)
    return {
      element: spot,
      label: node.name + ' → ' + choice.target + stroke,
      commit: () =>
        acceptChoice(
          () => choice,
          (m) => open(m.id)
        )
    }
  }

  let fx, index, side, label, targetPart, driver
  if (keys.insertGap != null) {
    const owner = get(keys.owner)
    targetPart = owner && part(owner.id)
    driver = get(keys.modSource)
    fx = chain.stagesAt(p, { owner, source: driver })
    index = +keys.insertGap
    label = moveLabel(node, owner, chain.orderOf(p, fx), index, driver)
  } else if (keys.insert || keys.join || keys.module) {
    const anchor = get(keys.join || keys.insert || keys.module)
    if (!anchor || node === anchor) return
    if (keys.module && (!chain.reorderable(anchor) || chain.isMixer(anchor))) return
    const here = chain.locate(p, anchor)
    const after = afterAnchor(spot, here, node, pointer)
    targetPart = here.part
    driver = here.source
    fx = here.fx
    index = here.index + Number(after)
    side = after ? 'after' : 'before'
    label =
      keys.join && anchor.kind === 'parallel'
        ? node.name +
          (after ? ' → After ' + anchor.name + ' joins' : ' → Before ' + anchor.name + ' splits')
        : moveLabel(node, here.through.at(-1)?.lane || targetPart, here.order, index, driver)
  } else {
    const owner = get(keys.lane || keys.part)
    targetPart = owner && part(owner.id)
    fx = owner?.fx || p.bus
    const order = chain.orderOf(p, fx)
    index = order.length
    label = moveLabel(node, owner, order, index)
  }

  if (node.kind === 'amp' && fx !== source.fx) return
  if (fx[0]?.kind === 'groups' && !index) return
  if (
    !chain.fits(p, targetPart, node, { from: source, source: driver }) ||
    chain.contains(node, fx)
  )
    return
  if (source?.pad && s.local && !targetPart) label += ' · ' + strokeLabel(s)
  const from = chain.orderOf(p, fx).indexOf(node)
  if (from >= 0 && (index === from || index === from + 1)) return
  return {
    element: spot,
    label,
    side,
    commit: () => moveInsert(node, driver || fx, index, get(keys.modPin))
  }
}

export { insertDrop, insertButton, addPathButton, laneActions, insertActions }
