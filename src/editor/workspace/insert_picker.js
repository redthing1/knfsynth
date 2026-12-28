import { inputPorts, portName } from './ports.js'
import { effectsFor } from '../../knf/patch/catalog.js'
import { button, cmd, div, gap, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { browse } from '../library/browser.js'
import { chain } from '../model/chain.js'
import { groups } from '../model/groups.js'
import { afterSources } from '../model/patch.js'
import { bandName } from '../model/outlets.js'
import { editor, tableGroupName } from './context.js'
import { endAudition } from './audition.js'
import { scoped } from './commands.js'
import { segments } from './controls.js'
import { editGroup } from './group_picker.js'
import { insertItem, pasteEffects } from './module_items.js'
import { entries, showPicker } from './module_picker.js'

function origin(part) {
  if (!part) return 'Dry sum'
  const sources = part.sources.filter((m) => !m.to)
  return sources.length === 1 ? portName(sources[0]) : 'Sources'
}

function splitInput(p, stage) {
  const { order, index, through, part } = chain.locate(p, stage)
  return order[index - 1]?.name || through.at(-1)?.lane.name || origin(part)
}

// name the two sides of the gap as the player hears them.
function neighbours({ owner, index, band }, part) {
  const p = editor.session.p
  if (owner?.kind === 'parallel') return [splitInput(p, owner), 'Join']
  if (part?.sources.includes(owner)) {
    const group = owner.kind === 'table' && band ? tableGroupName(owner) : bandName(owner)
    return [band ? group : portName(owner), afterSources(part).name]
  }

  const order = chain.orderOf(p, owner?.fx || p.bus)
  const gap = index ?? order.length
  const lane = owner?.kind === 'lane'
  const input = order[gap - 1]
  let left = input && chain.isMixer(input) ? input.name + ' join' : input?.name || origin(part)
  if (lane && !input) {
    const { stage } = chain.locate(p, owner)
    if (stage.kind === 'parallel') left = splitInput(p, stage)
    else {
      const ports = inputPorts(part || p).filter((port) => port.output === owner.id)
      left = ports.length === 1 ? ports[0].name : owner.name
    }
  }
  const end = lane ? owner.name + ' level' : part ? 'Level' : p.main.name
  const next = order[gap]
  return [left, next?.kind === 'parallel' ? next.name + ' split' : next?.name || end]
}

function neighbour(name) {
  const text = span('fx-neighbour', name)
  text.title = name
  return text
}

function route(target, [from, to], position) {
  const sibling = target.owner?.kind === 'parallel' && target.owner
  const split = target.parallel || sibling
  const node = span('fx-slot', 'FX')
  const amount = sibling ? chain.branchLevel : chain.equalLevel(2)
  const other = sibling ? sibling.lanes.length + ' branches' : 'Dry ' + amount + '%'
  const middle = split
    ? div('fx-fork', span('unchanged', other), row('fx-added', node, span('share', amount + '%')))
    : node
  const edge = () => span('connector', '›')
  const line = row('fx-route', neighbour(from), edge(), middle, edge(), neighbour(to))
  if (position) {
    line.prepend(position.earlier, gap())
    line.append(gap(), position.later)
  }
  return line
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
      items.push(cmd('Group sources…', () => editGroup(null, { part: owner })))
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

function gapControls(order, index, move) {
  const first = Number(order[0]?.kind === 'groups')
  if (order.length <= first) return

  function step(delta, icon, label, preposition) {
    const disabled = index + delta < first || index + delta > order.length
    const target = order[delta < 0 ? index - 1 : index]
    const name = disabled ? label : label + ' · ' + preposition + ' ' + target.name
    return button(name, { icon, disabled, action: () => move(index + delta, delta) })
  }
  return {
    earlier: step(-1, 'prev', 'Earlier', 'before'),
    later: step(1, 'next', 'Later', 'after')
  }
}

// the preview, audition and eventual insertion all point at this gap.
export function chooseFx(anchor, place, part, room, newPath) {
  const p = editor.session.p
  const fx = place.owner ? place.owner.fx : p.bus
  const order = fx ? chain.orderOf(p, fx) : []
  const label = span('fx-owner')
  const top = row('add-as')
  const preview = div('')
  const header = div('fx-header', top, preview)
  const list = div('')
  let nav, selected

  function show({ place, room, label: kind }) {
    endAudition()
    selected = kind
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
    preview.replaceChildren(route(target, ends, !newBranch && nav))
    const before = options.find((o) => o.before)?.before
    if (before)
      preview.append(
        row('module-listen', span('', before.name + ' · Before level'), symbol('headphones'))
      )
    entries(list, 'Effect', options)
  }

  function position(index, direction) {
    const gap = { ...place, index: index === order.length ? undefined : index }
    const choices = placements(gap, room)
    const choice = choices.find((c) => c.label === selected) || choices[0]
    top.replaceChildren(label)
    if (choices.length > 1)
      top.append(
        segments(
          'Place effect',
          choices.map((c) => c.label),
          choice.label,
          (_, i) => show(choices[i])
        )
      )

    nav = gapControls(order, index, position)
    show(choice)
    if (direction) {
      const { earlier, later } = nav
      const next = direction < 0 ? earlier : later
      const other = direction < 0 ? later : earlier
      ;(next.disabled ? other : next).focus({ preventScroll: true })
    }
  }

  position(place.index ?? order.length)
  showPicker(anchor, anchor.getAttribute('aria-label'), header, list)
}
