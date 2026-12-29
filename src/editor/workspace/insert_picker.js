import { audioGraph } from '../model/oscillators.js'
import { portName } from './ports.js'
import { feedbackPaths, splitInputs } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { $, button, cmd, div, gap, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { browse } from '../library/browser.js'
import { chain } from '../model/chain.js'
import { insertOptions, moveChoice } from '../model/choices.js'
import { groups } from '../model/groups.js'
import { afterSources } from '../model/patch.js'
import { bandName } from '../model/outlets.js'
import { editor, sendName, tableGroupName } from './context.js'
import { endAudition } from './audition.js'
import { scoped } from './commands.js'
import { segments } from './controls.js'
import { editGroup } from './group_picker.js'
import { groupSources } from './groups.js'
import { insertItem, moduleItem, pasteEffects } from './module_items.js'
import { entries, showPicker } from './module_picker.js'
import { open } from './navigation.js'

function origin(part) {
  if (!part) return 'Dry sum'
  const graph = audioGraph(part)
  const sources = part.sources.filter((m) => !graph.outputs(m).length)
  return sources.length === 1 ? portName(sources[0]) : 'Sources'
}

function splitInput(p, stage, moving) {
  const { order, index, through, part } = chain.locate(p, stage)
  const prior = moving && order[index - 1] === moving ? order[index - 2] : order[index - 1]
  return prior?.name || through.at(-1)?.lane.name || origin(part)
}

// name the two sides of the gap as the player hears them.
function neighbours({ owner, index, band }, part, moving) {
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
  if (feedbackPaths[owner?.kind]) return [input ? left : owner.name, order[gap]?.name || 'Feedback']
  if (lane && !input) {
    const { stage } = chain.locate(p, owner)
    if (stage.kind === 'parallel') left = splitInput(p, stage, moving)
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

const divisions = splitInputs.flatMap(({ ports = [] }, type) =>
  ports.map((name, i) => ({ type, input: i + 1, name, dry: ports[1 - i] }))
)

export function divisionOptions(choose, selected) {
  return divisions.map((pair) => ({
    ...cmd(pair.name, () => choose(pair)),
    hint: pair.dry + ' dry',
    current: selected === pair
  }))
}

function fork({ owner, division }, node, choose) {
  let other, added
  if (owner?.kind === 'parallel') {
    other = owner.lanes.length + ' branches'
    added = row('fx-added', node, span('share', chain.branchLevel + '%'))
  } else {
    const half = chain.equalLevel(2) + '%'
    const options = [
      { ...cmd('Full', () => choose()), hint: half + ' dry', current: !division },
      ...divisionOptions(choose, division)
    ]
    other = division ? division.dry + ' dry' : 'Dry ' + half
    const label = division?.name || 'Full ' + half
    const share = menu('Send to effect', options, label, 'key fx-source')
    share.append(symbol('down'))
    added = row('fx-added', share, span('connector', '›'), node)
  }
  return div('fx-fork', span('unchanged', other), added)
}

function route(target, [from, to], position, node, choose) {
  const split = target.parallel || target.owner?.kind === 'parallel'
  const middle = split ? fork(target, node, choose) : node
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
  options.push(...insertOptions(part, room).map((kind) => insertItem(target, kind)))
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

function pathNames({ owner, parent, stage }) {
  const name = stage && stage === owner ? feedbackPaths[owner.kind] : owner?.name || 'Shared'
  return [parent?.name, stage?.name, name].filter(Boolean)
}

function pathItem(p, path, active, choose) {
  const { owner, index } = path
  const name = pathNames(path).join(' › ')
  const order = chain.orderOf(p, owner?.fx || p.bus)
  const left = order[(index ?? order.length) - 1]
  let hint = order.length ? 'Before ' + order[0].name : 'Dry'
  if (left) hint = 'After ' + left.name + (chain.isMixer(left) ? ' joins' : '')
  return { ...cmd(name, () => choose(path)), hint, current: owner === active }
}

function listening(select) {
  return {
    select(trial) {
      this.current = trial
      select?.(trial)
    }
  }
}

// each destination remembers its own gap while comparing positions.
function movePosition(node, path, item) {
  const s = editor.session
  const part = s.owners.get(path.owner?.id)
  const order = chain.orderOf(s.p, path.owner?.fx || s.p.bus)
  const key = $('.menu-item', item.tool.parentElement)
  const names = pathNames(path)
  const title = row(
    'move-path',
    names.flatMap((name, i) => [i > 0 && span('connector', '›'), neighbour(name)])
  )
  const steps = row('move-steps')
  const slot = span('fx-slot', node.name)
  item.tool.before(steps)

  function show(index) {
    path.index = index
    const ends = neighbours(path, part, node)
    key.replaceChildren(title, route(path, ends, null, slot))
    const label = [ends[0], node.name, ends[1]].join(' › ')
    key.title = item.name + ' · ' + label
    key.setAttribute('aria-description', label)
    buttons = gapControls(order, index, change)
    if (!buttons) return
    const { earlier, later } = buttons
    earlier.tabIndex = later.tabIndex = -1
    steps.replaceChildren(earlier, later)
  }

  function change(index) {
    show(index)
    key.focus({ preventScroll: true })
    item.trial.refresh()
  }

  let buttons
  key.onkeydown = (e) => {
    if (e.key === ' ') return item.trial.hold(e)
    const step = e.key === 'ArrowLeft' ? buttons?.earlier : e.key === 'ArrowRight' && buttons?.later
    if (!step) return
    e.preventDefault()
    e.stopPropagation()
    step.click()
  }
  show(path.index ?? order.length)
}

export function chooseMove(anchor, node, paths) {
  const name = 'Move ' + node.name
  const list = div('move-picker')
  const loop = listening()
  const items = paths.map((path) => {
    const choice = moveChoice(editor.session, node, path)
    const item = moduleItem(pathNames(path).join(' › '), choice, (m) => open(m.id))
    item.trial.loop = loop
    return item
  })
  entries(list, name, items)
  items.forEach((item, i) => movePosition(node, paths[i], item))
  showPicker(anchor, name, null, list)
}

// the preview, audition and eventual insertion all point at this gap.
export function chooseFx(anchor, place, part, room, newPath) {
  const p = editor.session.p
  const paths = chain.insertPaths(p, part, place)
  let active = paths.find(({ owner }) => owner === place.owner)
  let nav, selected, division
  const destinations = () =>
    paths.map((path) => pathItem(p, path, selected.place.owner, switchPath))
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
  const loop = listening((trial) => {
    const item = trial && options.find((o) => o.trial === trial)
    slot.textContent = item?.name || 'FX'
    slot.title = item?.name || ''
    slot.classList.toggle('listening', !!item)
  })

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
    const feedback = feedbackPaths[owner?.kind]
    const name = feedback ? owner.name + ' › ' + feedback : owner?.name || 'Shared'
    const ends = neighbours(place, part)
    const newBranch = owner?.kind === 'parallel'
    const split = division ? division.name + ' → FX' : 'Dry + FX'
    const type = newBranch ? chain.branchName(p, owner) : parallel ? split : 'FX'
    const description = [ends[0], type, ends[1]].join(' › ')
    const target = { ...place, name: name + ' · ' + description }
    if (parallel) target.division = division
    options = effects(target, part, room, newPath)

    if (newBranch) label.textContent = paths.length === 1 ? name + ' · ' + type : type
    else label.textContent = name
    location.title = target.name
    preview.replaceChildren(
      route(target, ends, !newBranch && nav, slot, (next) => {
        division = next
        show(choice)
        $('.fx-source', preview).focus({ preventScroll: true })
      })
    )
    const before = options.find((o) => o.before)?.before
    if (before)
      preview.append(
        row('module-listen', span('', before.name + ' · Before level'), symbol('headphones'))
      )
    for (const item of options) if (item.trial) item.trial.loop = loop
    const columns = innerWidth >= 600 && options.length > 11 ? 2 : 1
    entries(list, 'Effect', options, { columns })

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
