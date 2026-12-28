import { effectsFor } from '../../knf/patch/catalog.js'
import { cmd, short } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { browse } from '../library/browser.js'
import { chain } from '../model/chain.js'
import { groups } from '../model/groups.js'
import { clean, remove } from '../model/compose.js'
import { chainNodes } from '../model/patch.js'
import { copyInsert, forStroke } from '../model/transfer.js'
import { captureBalance } from './strip.js'
import { editGroup } from './group_picker.js'
import { changeOrder, rename, scoped } from './commands.js'
import { clipboard, editor, get, part, strokeLabel } from './context.js'
import { listen } from './listening.js'
import { say } from './messages.js'
import { moduleMenu, insertItem, pasteItem } from './module_items.js'
import { open } from './navigation.js'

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

function insertButton(owner, { compact = false, name } = {}) {
  const label = name || 'Insert into ' + (owner?.name || 'shared output')
  const b = owner?.kind === 'lane' ? part(owner.id) : owner
  const room = freeSlots(b)
  const build = () => addFx(owner, b, room)
  const button = compact
    ? moduleMenu(label, build, '', 'key add-insert', 'plus')
    : moduleMenu(label, build, owner?.kind === 'lane' ? '+ FX · ' + owner.name : '+ FX')
  if (!compact && owner?.kind === 'lane') button.classList.add('lane-insert')
  return limit(button, room)
}

function copyAction(node, owner) {
  const s = editor.session
  const scope = s.scopeFor(node) ? s.scope : 'both'
  const suffix = owner?.pad ? ' · ' + strokeLabel(s, scope) : ''
  return cmd('Copy ' + node.name + suffix, () => {
    clipboard.processor = copyInsert(s.p, node, scope)
    const destination = chain.stereoOnly(node) ? 'Shared → + FX' : '+ FX'
    say(node.name + ' copied · paste from ' + destination)
  })
}

function pasteOptions(owner, parent) {
  const bundle = clipboard.processor
  const s = editor.session
  if (!bundle || !chain.fits(s.p, parent, bundle.processor)) return []
  const name = 'Paste ' + bundle.processor.name
  const local = parent?.pad && s.local
  if (!bundle.strokeNames || (parent?.pad && !local)) {
    const label = local ? name + ' · ' + strokeLabel(s) : name
    return [pasteItem(owner, label, bundle)]
  }

  const suffix = local ? ' → ' + strokeLabel(s) : ''
  return bundle.strokeNames.map((stroke, i) =>
    pasteItem(owner, name + ' · ' + stroke + suffix, forStroke(bundle, i ? 'B' : 'A'))
  )
}

function addFx(owner, parent, room) {
  const s = editor.session
  const effects = effectsFor(parent)
  const options = effects.map((kind) => insertItem(owner, kind))
  if (room >= 3) options.push(insertItem(owner, 'parallel'))
  if (!owner && groups.canAdd(s.p)) options.push(cmd('Group parts…', () => editGroup()))
  return [
    ...pasteOptions(owner, parent),
    ...(parent ? scoped(options) : options),
    cmd('Borrow FX…', () => browse('fx', owner))
  ]
}

function newPath(stage) {
  edit('Add parallel path', (p) => chain.addPath(p, stage))
}

function addPathButton(stage) {
  if (stage.kind === 'groups')
    return limit(
      short('New output group', '+ Group', () => editGroup()),
      freeSlots(null)
    )
  const button = short('Add path to ' + stage.name, '+ Path', () => newPath(stage))
  button.dataset.newLane = stage.id
  return limit(button, freeSlots(part(stage.id)))
}

function move(p, node, target, at) {
  chain.move(p, node, target, at, editor.session.local)
  clean(p)
  return node
}

function moveInsert(node, target, at) {
  edit('Move ' + node.name, (p) => move(p, node, target, at))
}

function destinations(node, place) {
  const list = []
  for (const m of chainNodes(place.root)) {
    if (!chain.isMixer(m)) continue
    for (const lane of m.lanes) {
      if (lane.fx === place.fx || chain.contains(node, lane.fx)) continue
      list.push(cmd(m.name + ' · ' + lane.name, () => moveInsert(node, lane.fx)))
    }
  }
  const outside = place.through.at(-1)
  if (outside) {
    const { stage, fx, index } = outside
    list.unshift(
      ...(stage.kind === 'groups'
        ? []
        : [cmd('Before ' + stage.name, () => moveInsert(node, fx, index))]),
      cmd('After ' + stage.name, () => moveInsert(node, fx, index + 1))
    )
  }
  return list
}

function flatten(stage, keep = stage.lanes) {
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
    for (const part of groups.members(s.p, lane))
      list.push(
        cmd('Open ' + (part.pad ? get(part.pad).name + ' · ' : '') + part.name, () =>
          open(s.editorFor(part))
        )
      )
    list.push(
      cmd('Remove ' + lane.name + ' · route to Direct', () =>
        edit('Remove ' + lane.name, (p) => {
          remove(p, lane)
          return groups.mixer(p) || p.bus[0] || p.main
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

function insertActions(node) {
  const s = editor.session
  const place = chain.locate(s.p, node)
  if (node.kind === 'groups') {
    const list = [cmd('Capture balance as macro', () => captureBalance(node))]
    if (groups.canAdd(s.p)) list.unshift(cmd('New group…', () => editGroup()))
    return list
  }
  const list = [copyAction(node, place.part), ...changeOrder(place.fx, node)]
  const moves = destinations(node, place)
  if (moves.length)
    list.push(cmd('Move to…', (anchor) => openCommands(anchor, 'Move ' + node.name, moves)))
  const room = freeSlots(place.part)
  if (room >= 3)
    list.push(
      cmd('Put in parallel', () =>
        edit('Put ' + node.name + ' in parallel', (p) => chain.split(p, node))
      )
    )
  if (node.kind === 'parallel') {
    if (room) list.push(cmd('Add path', () => newPath(node)))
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

function insertDrop(node, target, pointer) {
  const spot = target?.closest('[data-insert],[data-lane],[data-new-lane],[data-join],[data-part]')
  if (!spot) return
  if (spot.disabled) return
  const keys = spot.dataset
  const { session: s } = editor
  const p = s.p
  const source = part(node.id)
  if (keys.newLane) {
    const stage = get(keys.newLane)
    if (
      !stage ||
      stage === node ||
      !chain.fits(p, part(stage.id), node, { from: source, extra: 1 }) ||
      chain.contains(node, chain.locate(p, stage).fx)
    )
      return
    return {
      element: spot,
      label:
        node.name +
        ' → new path' +
        (source?.pad && s.local && !part(stage.id) ? ' · ' + strokeLabel(s) : ''),
      commit: () =>
        edit('Move to new path', (patch) => {
          const lane = chain.addPath(patch, stage)
          return move(patch, node, lane.fx)
        })
    }
  }

  let fx, index, side, label, targetPart
  if (keys.insert || keys.join) {
    const anchor = get(keys.join || keys.insert)
    if (!anchor || node === anchor) return
    const here = chain.locate(p, anchor)
    const rect = spot.getBoundingClientRect()
    const after = keys.join ? keys.side === 'after' : pointer.clientX >= rect.left + rect.width / 2
    targetPart = here.part
    fx = here.fx
    index = here.index + Number(after)
    side = after ? 'after' : 'before'
    label = node.name + ' ' + side + ' ' + anchor.name
  } else {
    const owner = get(keys.lane || keys.part)
    targetPart = owner && part(owner.id)
    fx = owner?.fx || p.bus
    index = fx.length
    label = node.name + ' → ' + (owner?.name || 'Shared')
  }

  if (fx[0]?.kind === 'groups' && !index) return
  if (!chain.fits(p, targetPart, node, { from: source }) || chain.contains(node, fx)) return
  if (source?.pad && s.local && !targetPart) label += ' · ' + strokeLabel(s)
  const from = fx.indexOf(node)
  if (from >= 0 && (index === from || index === from + 1)) return
  return { element: spot, label, side, commit: () => moveInsert(node, fx, index) }
}

export { insertDrop, insertButton, addPathButton, laneActions, insertActions }
