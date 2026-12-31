import { audioGraph } from '../model/oscillators.js'
import { portName } from './ports.js'
import { feedbackPaths, splitInputs } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { $, $$, button, cmd, div, gap, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { browse } from '../library/browser.js'
import { chain } from '../model/chain.js'
import { dryBranch, insertOptions, moveChoice } from '../model/choices.js'
import { groups } from '../model/groups.js'
import { afterSources } from '../model/patch.js'
import { bandName } from '../model/outlets.js'
import { editor, routeNames, sendName, strokeLabel, tableGroupName, val } from './context.js'
import { listening } from './audition.js'
import { modOutput } from './driver.js'
import { segments } from './controls.js'
import { editGroup } from './group_picker.js'
import { groupSources } from './groups.js'
import { compareItems } from './model_comparison.js'
import { insertItem, moduleItem, pasteEffects } from './module_items.js'
import { effectList, entries, showPicker } from './module_picker.js'
import { open } from './navigation.js'

function origin(part) {
  if (!part) return 'Dry sum'
  const graph = audioGraph(part)
  const sources = part.sources.filter((m) => !graph.outputs(m).length)
  return sources.length === 1 ? portName(sources[0]) : 'Sources'
}

function outputName(node) {
  return node && chain.isMixer(node) ? node.name + ' join' : node?.name
}

function splitInput(p, stage, moving) {
  const { order, index, through, part } = chain.locate(p, stage)
  const prior = moving && order[index - 1] === moving ? order[index - 2] : order[index - 1]
  return outputName(prior) || through.at(-1)?.lane.name || origin(part)
}

// name the two sides of the gap as the player hears them.
function neighbours(place, part, moving) {
  const { owner, index, band, source, pin } = place
  const p = editor.session.p
  if (owner?.kind === 'parallel') return [splitInput(p, owner), outputName(owner)]
  if (part?.sources.includes(owner)) {
    const group = owner.kind === 'table' && band ? tableGroupName(owner) : bandName(owner)
    return [band ? group : portName(owner), afterSources(part).name]
  }

  const order = moving?.order || chain.orderAt(p, place)
  const gap = index ?? order.length
  if (source)
    return [order[gap - 1]?.name || source.name, order[gap]?.name || modOutput(source, pin)]
  const lane = owner?.kind === 'lane'
  const input = order[gap - 1]
  let left = outputName(input) || origin(part)
  if (feedbackPaths[owner?.kind]) return [input ? left : owner.name, order[gap]?.name || 'Feedback']
  if (lane && !input) {
    const { stage } = chain.locate(p, owner)
    if (stage.kind === 'parallel') {
      const input = val(owner, 'input')
      const port = input && editor.session.branchInputs(stage)[input]
      left = port || splitInput(p, stage, moving?.node)
    } else {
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

function inputPicker(options, text) {
  const share = menu('Send to effect', options, text, 'key fx-source')
  share.append(symbol('down'))
  return [share, span('connector', '›')]
}

function fork({ owner, division, input }, node, choose) {
  let other, added
  if (owner?.kind === 'parallel') {
    other = routeNames(owner) || owner.lanes.length + ' branches'
    const ports = editor.session.branchInputs(owner)
    const options = ports.map((name, i) => ({
      ...cmd(name, () => choose(i)),
      current: i === input
    }))
    const pick = ports.length ? inputPicker(options, ports[input]) : []
    added = row('fx-added', ...pick, node, span('share', chain.branchLevel + '%'))
  } else {
    const half = chain.equalLevel(2) + '%'
    const options = [
      { ...cmd('Full', () => choose()), hint: half + ' dry', current: !division },
      ...divisionOptions(choose, division)
    ]
    other = division ? division.dry + ' dry' : 'Dry ' + half
    const label = division?.name || 'Full ' + half
    added = row('fx-added', ...inputPicker(options, label), node)
  }
  return div('fx-fork', span('unchanged', neighbour(other)), added)
}

function signalLine([from, to], middle) {
  const edge = () => span('connector', '›')
  return row('fx-route', neighbour(from), edge(), middle, edge(), neighbour(to))
}

function route(target, ends, position, node, choose) {
  const split = target.parallel || target.owner?.kind === 'parallel'
  const line = signalLine(ends, split ? fork(target, node, choose) : node)
  if (position) {
    line.prepend(position.earlier, gap())
    line.append(gap(), position.later)
  }
  return line
}

function effects(target, part, room) {
  const { owner, index, parallel } = target
  const adding = owner?.kind === 'parallel'
  const options = []
  if (adding) {
    const dry = dryBranch(editor.session, target)
    const item = moduleItem('Dry branch', dry, (lane) => open(lane.id))
    options.push({ ...item, effect: 'Dry branch' })
  }
  options.push(...insertOptions(part, room, target.source).map((kind) => insertItem(target, kind)))
  if (parallel) options.push(insertItem({ ...target, parallel: false }, 'parallel'))
  const items = [...pasteEffects(target, part, room), ...options]
  if (room > 0) items.push(cmd('Borrow FX…', () => browse('fx', target)))
  if (!target.source && !parallel && index == null) {
    if (owner?.kind === 'part' && groups.canAdd(owner))
      items.push(cmd('Group sources…', () => editGroup(null, { part: owner })))
    if (!owner && groups.canAdd(editor.session.p))
      items.push(cmd('Group parts…', () => editGroup()))
  }
  return items
}

function placements(place, room) {
  if (place.source || place.owner?.kind === 'parallel') return [{ place, room }]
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

function stepControls(index, first, last, move, label) {
  if (last <= first) return
  function step(delta, icon) {
    const next = index + delta
    const disabled = next < first || next > last
    return button(label(delta, disabled), { icon, disabled, action: () => move(next, delta) })
  }
  return { earlier: step(-1, 'prev'), later: step(1, 'next') }
}

function gapControls(order, index, move) {
  const first = Number(order[0]?.kind === 'groups')
  return stepControls(index, first, order.length, move, (delta, disabled) => {
    if (delta < 0) return disabled ? 'Earlier' : 'Earlier · before ' + order[index - 1].name
    return disabled ? 'Later' : 'Later · after ' + order[index].name
  })
}

function pathNames({ owner, parent, stage, source, newLane }) {
  if (newLane) return [parent?.name, owner.name, '+ ' + newLane].filter(Boolean)
  if (source) return [source.name, 'Mod FX']
  const feedback = feedbackPaths[owner?.kind]
  if (feedback) return [parent?.name, owner.name, feedback].filter(Boolean)
  return [parent?.name, stage?.name, owner?.name || 'Shared'].filter(Boolean)
}

function pathItem(p, path, active, choose) {
  const { owner, index } = path
  const name = pathNames(path).join(' › ')
  const item = { ...cmd(name, () => choose(path)), current: owner === active }
  if (owner?.kind === 'parallel') return { ...item, hint: owner.lanes.length + ' branches' }
  const order = chain.orderAt(p, path)
  const left = order[(index ?? order.length) - 1]
  let hint = order.length ? 'Before ' + order[0].name : 'Dry'
  if (left) hint = 'After ' + left.name + (chain.isMixer(left) ? ' joins' : '')
  return { ...item, hint }
}

function moveEnds({ node, path, order }) {
  const s = editor.session
  if (!path.newLane) return neighbours(path, s.owners.get(path.owner?.id), { order })
  const source = s.branchInputs(path.owner)[path.input] || splitInput(s.p, path.owner, node)
  return [source, outputName(path.owner)]
}

export function moveLabel(choice) {
  const { node, path } = choice
  const s = editor.session
  const from = s.owners.get(node.id)
  const to = s.owners.get(path.owner?.id)
  const stroke = from?.pad && s.local && !to ? ' · ' + strokeLabel(s) : ''
  let title = path.owner?.name || 'Shared'
  if (path.source) title = path.source.name + ' · Mod FX'
  if (path.newLane) title = '+ ' + path.newLane + ' · ' + chain.branchLevel + '%'
  const slot = span('fx-slot', node.name)
  const left = path.empty && span('move-empty', path.empty.lane.name + ' ' + path.empty.state)
  return row(
    'move-label',
    span('fx-owner', title + stroke),
    signalLine(moveEnds(choice), slot),
    left
  )
}

// each destination remembers its own gap while comparing positions.
function movePosition(item, mark) {
  const { node, path, order, current } = item.choice
  const s = editor.session
  const ports = path.newLane && s.branchInputs(path.owner)
  const key = $('.menu-item', item.tool.parentElement)
  const names = pathNames(path)
  const shown = path.newLane ? names.slice(-2) : names
  const title = row(
    'move-path',
    shown.flatMap((name, i) => [i > 0 && span('connector', '›'), neighbour(name)])
  )
  const share = path.newLane && chain.branchLevel + '%'
  if (share) title.append(span('move-share', share))
  const { empty } = path
  const steps = row('move-steps')
  const slot = span('fx-slot', node.name)
  item.tool.before(steps)

  function show(index) {
    if (path.newLane) {
      path.input = index
      buttons = stepControls(
        index,
        0,
        ports.length - 1,
        change,
        (delta) => 'Input · ' + (ports[index + delta] || ports[index])
      )
    } else {
      path.index = index
      buttons = gapControls(order, index, change)
    }
    const ends = moveEnds(item.choice)
    const line = signalLine(ends, slot)
    if (current()) line.append(symbol('check'))
    key.setAttribute('aria-current', current())
    key.replaceChildren(title, line)
    const label = [
      [ends[0], node.name, ends[1]].join(' › '),
      share,
      empty && empty.lane.name + ' ' + empty.state
    ]
      .filter(Boolean)
      .join(' · ')
    key.title = item.name + ' · ' + label + ' · Hold or M to compare'
    key.setAttribute('aria-description', label)
    if (buttons) {
      const { earlier, later } = buttons
      earlier.tabIndex = later.tabIndex = -1
      steps.replaceChildren(earlier, later)
    }
    if (empty) steps.prepend(row('move-empty', neighbour(empty.lane.name), span('', empty.state)))
  }

  function change(index) {
    show(index)
    key.focus({ preventScroll: true })
    mark(item)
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
  show(path.newLane ? path.input : (path.index ?? order.length))
}

export function chooseMove(anchor, node, paths) {
  const name = 'Move ' + node.name
  const list = div('move-picker')
  const loop = listening()
  const items = paths.map((path) => {
    const choice = moveChoice(editor.session, node, path)
    const item = moduleItem(pathNames(path).join(' › '), choice, (m) => m && open(m.id))
    return { ...item, choice }
  })
  let clear, selected
  function mark(item) {
    clear?.()
    selected?.classList.remove('move-target')
    selected = item.tool.parentElement
    selected.classList.add('move-target')
    clear = highlightGap(editor.session.p, item.choice.gap)
  }
  function visit(item) {
    if (loop.playing?.held() && loop.playing !== item.trial) item.trial.play()
    mark(item)
  }
  const focus = items.findIndex((item) => item.choice.current())
  entries(list, name, compareItems(items, loop, mark), { focus, visit })
  for (const item of items) movePosition(item, mark)
  const popup = showPicker(anchor, name, null, list)
  popup.addEventListener('close', () => clear?.(), { once: true })
}

// the strip, the mixer and the map can show the same insertion point.
function highlightGap(p, place) {
  const { owner, index, source } = place
  const branch = owner?.kind === 'parallel'
  const at = branch ? 0 : (index ?? chain.orderAt(p, place).length)
  const slots = branch
    ? $$('[data-new-lane="' + owner.id + '"]')
    : $$('[data-insert-gap="' + at + '"]').filter(
        ({ dataset }) => dataset.owner === (owner?.id || '') && dataset.modSource === source?.id
      )
  for (const key of slots) key.dataset.placing = ''
  return () => {
    for (const key of slots) delete key.dataset.placing
  }
}

export function chooseFx(anchor, place, part, room) {
  const p = editor.session.p
  const { paths, splits } = chain.insertPaths(p, part, place)
  let active = paths.find(({ owner }) => owner === place.owner) || place
  let nav, selected, division, clearGap
  const series = picker('Choose effect path', paths)
  const branch = picker('Choose split', splits)
  const top = row('add-as')
  const stroke =
    part?.pad && editor.session.local ? span('fx-stroke', strokeLabel(editor.session)) : null
  const preview = div('')
  const header = div('fx-header', top, preview)
  const slot = span('fx-slot', 'FX')
  const { list, replace } = effectList('Effect', (item, playing) => {
    slot.textContent = item?.effect ? item.name : 'FX'
    slot.title = slot.textContent
    slot.classList.toggle('listening', playing)
  })

  function picker(name, choices) {
    const label = span('fx-owner')
    if (choices.length < 2) return { label, key: label }
    const items = () => choices.map((path) => pathItem(p, path, selected.place.owner, switchPath))
    const key = menu(name, items, label, 'key fx-path')
    key.append(symbol('down'))
    return { label, key }
  }

  function switchPath(path) {
    if (selected.place.owner === path.owner) return
    // a branch belongs to a split. leave the serial gap intact for comparison.
    if (path.owner?.kind === 'parallel') {
      selected.place = path
      return show(selected)
    }
    active = path
    position(active.index)
  }

  function show(choice) {
    selected = choice
    const { place, room } = choice
    const { owner, parallel } = place
    const newBranch = owner?.kind === 'parallel'
    const path = newBranch ? splits.find((path) => path.owner === owner) : active
    const name = pathNames(path).join(' › ')
    const ends = neighbours(place, part)
    const split = division ? division.name + ' → FX' : 'Dry + FX'
    const type = newBranch ? chain.branchName(p, owner) : parallel ? split : 'FX'
    const description = [ends[0], type, ends[1]].join(' › ')
    const target = { ...place, name: name + ' · ' + description }
    if (parallel) target.division = division
    if (newBranch) {
      const sameSplit = active.stage === owner
      target.input = place.input ?? (sameSplit ? val(active.owner, 'input') : 0)
    }
    const options = effects(target, part, room)
    clearGap?.()
    clearGap = highlightGap(p, place)

    const { key, label } = newBranch ? branch : series
    if (top.firstChild !== key) top.firstChild.replaceWith(key)
    label.textContent = newBranch ? name + ' › ' + type : name
    key.title = target.name
    preview.replaceChildren(
      route(target, ends, !newBranch && nav, slot, (next) => {
        if (newBranch) place.input = next
        else division = next
        show(choice)
        $('.fx-source', preview).focus({ preventScroll: true })
      })
    )
    const before = options.find((o) => o.before)?.before
    if (before)
      preview.append(
        row('module-listen', span('', before.name + ' · Before level'), symbol('headphones'))
      )
    replace(options)
  }

  function position(index, direction) {
    const order = chain.orderAt(p, active)
    index ??= order.length
    active.index = index === order.length ? undefined : index
    const gap = { ...place, owner: active.owner, index: active.index }
    const choices = placements(gap, room)
    const choice = choices.find((c) => c.label === selected?.label) || choices[0]
    top.replaceChildren(series.key)
    if (stroke) top.append(stroke)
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
  const popup = showPicker(anchor, anchor.getAttribute('aria-label'), header, list)
  popup.addEventListener('close', () => clearGap(), { once: true })
}
