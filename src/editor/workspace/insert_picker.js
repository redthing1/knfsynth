import { inputPorts, portName } from './ports.js'
import { effectsFor } from '../../knf/patch/catalog.js'
import { cmd, div, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { browse } from '../library/browser.js'
import { chain } from '../model/chain.js'
import { groups } from '../model/groups.js'
import { bandName } from '../model/outlets.js'
import { editor, tableGroupName } from './context.js'
import { endAudition } from './audition.js'
import { scoped } from './commands.js'
import { segments } from './controls.js'
import { editGroup } from './group_picker.js'
import { insertItem, pasteEffects } from './module_items.js'
import { entries, showPicker } from './module_picker.js'

function splitInput(p, stage) {
  const { fx, index, through, part } = chain.locate(p, stage)
  const prior = fx[index - 1]
  if (prior && (prior.kind !== 'groups' || !part)) return prior.name
  return through.at(-1)?.lane.name || part?.amp.name || 'Dry sum'
}

// name the two sides of the gap as the player hears them.
function neighbours({ owner, index, band }, part) {
  const p = editor.session.p
  if (owner?.kind === 'parallel') return [splitInput(p, owner), 'Join']
  if (part?.sources.includes(owner)) {
    const group = owner.kind === 'table' && band ? tableGroupName(owner) : bandName(owner)
    return [band ? group : portName(owner), part.amp.name]
  }

  const fx = owner?.fx || p.bus
  const gap = index ?? fx.length
  const lane = owner?.kind === 'lane'
  let input = fx[gap - 1]
  if (part && input?.kind === 'groups') input = part.amp
  let left =
    input?.kind === 'parallel' ? input.name + ' join' : input?.name || part?.amp.name || 'Dry sum'
  if (lane && !input) {
    const { stage } = chain.locate(p, owner)
    if (stage.kind === 'parallel') left = splitInput(p, stage)
    else {
      const ports = inputPorts(part || p).filter((port) => port.output === owner.id)
      left = ports.length === 1 ? ports[0].name : owner.name
    }
  }
  const end = lane ? owner.name + ' level' : part ? 'Level' : p.main.name
  const next = fx[gap]
  return [left, next?.kind === 'parallel' ? next.name + ' split' : next?.name || end]
}

function neighbour(name) {
  const text = span('fx-neighbour', name)
  text.title = name
  return text
}

function route(target, [from, to]) {
  const sibling = target.owner?.kind === 'parallel' && target.owner
  const split = target.parallel || sibling
  const node = span('fx-slot', 'FX')
  const amount = sibling ? chain.branchLevel : chain.equalLevel(2)
  const other = sibling ? sibling.lanes.length + ' branches' : 'Dry ' + amount + '%'
  const middle = split
    ? div('fx-fork', span('unchanged', other), row('fx-added', node, span('share', amount + '%')))
    : node
  const edge = () => span('connector', '›')
  return row('fx-route', neighbour(from), edge(), middle, edge(), neighbour(to))
}

function effects(target, part, room, newPath) {
  const { owner, index, parallel } = target
  const adding = owner?.kind === 'parallel'
  const options = []
  if (adding) options.push(cmd('Dry branch', () => newPath(owner)))
  if (room > 0) options.push(...effectsFor(part).map((kind) => insertItem(target, kind)))
  if (parallel) options.push(insertItem({ ...target, parallel: false }, 'parallel'))
  const items = [...pasteEffects(target, part, room), ...(part ? scoped(options) : options)]
  if (room > 0) items.push(cmd('Borrow FX…', () => browse('fx', target)))
  if (!parallel && index == null) {
    if (owner?.kind === 'part' && groups.canAdd(owner))
      items.push(cmd('Group sources…', () => editGroup(null, [], [], owner)))
    if (!owner && groups.canAdd(editor.session.p))
      items.push(cmd('Group parts…', () => editGroup()))
  }
  return items
}

function placements(place, room) {
  if (place.owner?.kind === 'parallel') return [{ place, room }]
  const choices = [{ label: 'Series', place, room }]
  if (room >= chain.splitSlots)
    choices.push({
      label: 'Split here',
      place: { ...place, parallel: true },
      room: room - chain.splitSlots
    })
  const sibling = chain.parallelAt(editor.session.p, place)
  if (sibling && room >= 1)
    choices.push({ label: '+ Branch', place: { owner: sibling }, room: room - 1 })
  return choices
}

export function chooseFx(anchor, place, part, room, newPath) {
  const choices = placements(place, room)
  const label = span('fx-owner')
  const mode =
    choices.length > 1 &&
    segments(
      'Place effect',
      choices.map((c) => c.label),
      choices[0].label,
      (_, i) => show(choices[i])
    )
  const header = div('fx-header', row('add-as', label, mode))
  const preview = div('')
  header.append(preview)
  const list = div('')
  function show({ place, room }) {
    endAudition()
    const { owner, parallel } = place
    const name = owner?.name || 'Shared'
    const ends = neighbours(place, part)
    const newBranch = owner?.kind === 'parallel'
    const slot = newBranch ? 'Branch ' + (owner.lanes.length + 1) : parallel ? 'Dry + FX' : 'FX'
    const description = [ends[0], slot, ends[1]].join(' › ')
    const target = { ...place, name: name + ' · ' + description }
    const options = effects(target, part, room, newPath)
    label.textContent = newBranch ? name + ' · ' + slot : name
    label.title = target.name
    const before = options.find((o) => o.before)?.before
    preview.replaceChildren(route(target, ends))
    if (before)
      preview.append(
        row('module-listen', span('', before.name + ' · Before level'), symbol('headphones'))
      )
    entries(list, 'Effect', options)
  }
  show(choices[0])
  showPicker(anchor, anchor.getAttribute('aria-label'), header, list)
}
