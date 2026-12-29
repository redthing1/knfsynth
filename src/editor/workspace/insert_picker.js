import { portName } from './ports.js'
import { effectsFor } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { button, cmd, div, gap, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { browse } from '../library/browser.js'
import { chain } from '../model/chain.js'
import { groups } from '../model/groups.js'
import { afterSources } from '../model/patch.js'
import { bandName } from '../model/outlets.js'
import { editor, sendName, tableGroupName } from './context.js'
import { endAudition } from './audition.js'
import { scoped } from './commands.js'
import { segments } from './controls.js'
import { editGroup } from './group_picker.js'
import { groupSources } from './groups.js'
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
  if (owner?.kind === 'parallel') return [splitInput(p, owner), owner.name + ' join']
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
      const { members, sent, name } = groupSources(part || p, owner)
      left = !members.length && sent.length === 1 ? sendName(sent[0]) : name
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

function route(target, [from, to], position, node) {
  const sibling = target.owner?.kind === 'parallel' && target.owner
  const split = target.parallel || sibling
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

function pathItem(p, path, active, choose) {
  const { owner, parent, stage, index } = path
  const name = [parent?.name, stage?.name, owner?.name || 'Shared'].filter(Boolean).join(' › ')
  const order = chain.orderOf(p, owner?.fx || p.bus)
  const left = order[(index ?? order.length) - 1]
  let hint = order.length ? 'Before ' + order[0].name : 'Dry'
  if (left) hint = 'After ' + left.name + (chain.isMixer(left) ? ' joins' : '')
  return { ...cmd(name, () => choose(path)), hint, current: owner === active }
}

// the preview, audition and eventual insertion all point at this gap.
export function chooseFx(anchor, place, part, room, newPath) {
  const p = editor.session.p
  const paths = chain.insertPaths(p, part, place)
  let active = paths.find(({ owner }) => owner === place.owner)
  let nav, selected
  const destinations = () => paths.map((path) => pathItem(p, path, selected.place.owner, switchPath))
  const label = span('fx-owner')
  let location = label
  if (paths.length > 1) {
    location = menu('Choose effect path', destinations, label, 'key fx-path')
    location.append(symbol('down'))
  }
  const top = row('add-as')
  const preview = div('')
  const header = div('fx-header', top, preview)
  const list = div('')
  const slot = span('fx-slot', 'FX')
  let options = []
  const loop = {
    select(trial) {
      this.current = trial
      const item = trial && options.find((o) => o.trial === trial)
      slot.textContent = item?.name || 'FX'
      slot.title = item?.name || ''
      slot.classList.toggle('listening', !!item)
    }
  }

  function switchPath(path) {
    if (selected.place.owner === path.owner) return
    active = path
    selected = undefined
    position(active.index)
  }

  function show(choice) {
    const playing = loop.current && options.find((o) => o.trial === loop.current)
    selected = choice
    const { place, room } = choice
    const { owner, parallel } = place
    const name = owner?.name || 'Shared'
    const ends = neighbours(place, part)
    const newBranch = owner?.kind === 'parallel'
    const type = newBranch ? 'Branch ' + (owner.lanes.length + 1) : parallel ? 'Dry + FX' : 'FX'
    const description = [ends[0], type, ends[1]].join(' › ')
    const target = { ...place, name: name + ' · ' + description }
    options = effects(target, part, room, newPath)

    if (newBranch) label.textContent = paths.length === 1 ? name + ' · ' + type : type
    else label.textContent = name
    location.title = target.name
    preview.replaceChildren(route(target, ends, !newBranch && nav, slot))
    const before = options.find((o) => o.before)?.before
    if (before)
      preview.append(
        row('module-listen', span('', before.name + ' · Before level'), symbol('headphones'))
      )
    for (const item of options) if (item.trial) item.trial.loop = loop
    entries(list, 'Effect', options)

    const next = playing && options.find((o) => o.effect === playing.effect)
    if (next?.trial) next.trial.play()
    else endAudition()
  }

  function position(index, direction) {
    const fx = active.owner ? active.owner.fx : p.bus
    const order = fx ? chain.orderOf(p, fx) : []
    index ??= order.length
    active.index = index === order.length ? undefined : index
    const gap = { ...place, owner: active.owner, index: active.index }
    const choices = placements(gap, room)
    const choice = choices.find((c) => c.label === selected?.label) || choices[0]
    top.replaceChildren(location)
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

  position(active.index)
  showPicker(anchor, anchor.getAttribute('aria-label'), header, list)
}
