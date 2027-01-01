import { splitInputs } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { $, cmd, div, gap, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { browse } from '../library/browser.js'
import { chain } from '../model/chain.js'
import { dryBranch, insertOptions } from '../model/choices.js'
import { groups } from '../model/groups.js'
import { editor, routeNames, strokeLabel, val } from './context.js'
import { segments } from './controls.js'
import { editGroup } from './group_picker.js'
import { insertItem, moduleItem, pasteEffects } from './module_items.js'
import { effectList, showPicker } from './module_picker.js'
import { open } from './navigation.js'
import { highlightGap } from './path/gaps.js'
import { gapControls, neighbour, neighbours, pathNames, signalLine } from './path/preview.js'
import { targets } from './path/targets.js'
import { portName } from './ports.js'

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

function pathItem(p, path, active, choose) {
  const { owner, index } = path
  const name = pathNames(path).join(' › ')
  const item = { ...cmd(name, () => choose(path)), current: path === active }
  if (owner?.kind === 'parallel') return { ...item, hint: owner.lanes.length + ' branches' }
  if (editor.session.owners.get(owner?.id)?.sources.includes(owner)) return item
  const order = chain.orderAt(p, path)
  const left = order[(index ?? order.length) - 1]
  let hint = order.length ? 'Before ' + order[0].name : 'Dry'
  if (left) hint = 'After ' + left.name + (chain.isMixer(left) ? ' joins' : '')
  return { ...item, hint }
}

function positionChoices(choices, active, at, choose) {
  const names = choices.map(({ name, node, band }) => name || portName(node, band) + ' only')
  const i = choices.findIndex(
    ({ path, index }) => path === active && (index == null || index === at)
  )
  const control = segments('Process', names, names[i], (_, index) => {
    const choice = choices[index]
    choose(choice.path, choice.index)
  })
  control.classList.add('fx-locations')
  return control
}

export function chooseFx(anchor, place, part) {
  const { p } = editor.session
  const model = targets(p, part, place)
  let active = model.first
  if (!active) return
  let parallel = false,
    division,
    clearGap
  const location = span('fx-owner')
  const paths = () => model.available.map((path) => pathItem(p, path, active, select))
  const picker =
    model.available.length > 1
      ? menu('Choose effect path', paths, location, 'key fx-path')
      : location
  if (picker !== location) picker.append(symbol('down'))

  const stroke =
    part?.pad && editor.session.local ? span('fx-stroke', strokeLabel(editor.session)) : null
  const header = div('fx-header')
  const slot = span('fx-slot', 'FX')
  const { list, replace } = effectList('Effect', (item, playing) => {
    slot.textContent = item?.effect ? item.name : 'FX'
    slot.title = slot.textContent
    slot.classList.toggle('listening', playing)
  })

  function select(path, index) {
    if (path.owner?.kind === 'parallel' && path.input == null && active.stage === path.owner)
      path.input = val(active.owner, 'input')
    active = path
    if (index != null) active.index = index
    show()
  }

  function show(direction) {
    const { owner } = active
    const branch = owner?.kind === 'parallel'
    const room = model.room(active)
    const canSplit = !branch && !active.source && room >= chain.splitSlots
    if (!canSplit) parallel = false
    const choices = model.nearby(active)
    const simple =
      choices.length > 1 && model.available.every((path) => choices.some((c) => c.path === path))
    const stage = choices.find(({ path }) => path.owner?.kind === 'parallel')?.path.owner
    const label = simple ? span('fx-owner', stage?.name || part?.name || 'Shared') : picker
    const top = row('add-as', label, stroke)
    const focused =
      header.contains(document.activeElement) &&
      document.activeElement.closest('[role=radiogroup]')?.getAttribute('aria-label')
    if (canSplit) {
      top.append(
        segments(
          'Place effect',
          ['Series', 'Parallel'],
          parallel ? 'Parallel' : 'Series',
          (_, i) => {
            parallel = i === 1
            show()
          }
        )
      )
    }

    const order = chain.orderAt(p, active)
    const at = active.index ?? order.length
    const nav =
      !branch &&
      gapControls(order, at, (index, delta) => {
        active.index = index
        show(delta)
      })
    const name = pathNames(active).join(' › ')
    location.textContent = name
    const ends = neighbours(active, part)
    const split = division ? division.name + ' → FX' : 'Dry + FX'
    const type = branch ? chain.branchName(p, owner) : parallel ? split : 'FX'
    const target = { ...active, name: name + ' · ' + [ends[0], type, ends[1]].join(' › ') }
    if (target.index === order.length) delete target.index
    if (parallel) Object.assign(target, { parallel, division })
    if (branch) target.input ??= 0

    picker.title = target.name
    clearGap?.()
    clearGap = highlightGap(p, active)
    const preview = route(target, ends, nav, slot, (next) => {
      if (branch) active.input = next
      else division = next
      show()
      $('.fx-source', header).focus({ preventScroll: true })
    })
    const nearby = choices.length > 1 && positionChoices(choices, active, at, select)
    header.replaceChildren(top)
    if (nearby) header.append(nearby)
    header.append(preview)

    const options = effects(target, part, room - (parallel ? chain.splitSlots : 0))
    const before = options.find((o) => o.before)?.before
    if (before)
      header.append(
        row('module-listen', span('', before.name + ' · Before level'), symbol('headphones'))
      )
    replace(options)
    if (focused) {
      const current = $('[aria-label="' + focused + '"] [aria-checked=true]', header)
      current?.focus({ preventScroll: true })
    }
    if (direction) {
      const { earlier, later } = nav
      const next = direction < 0 ? earlier : later
      const other = direction < 0 ? later : earlier
      ;(next.disabled ? other : next).focus({ preventScroll: true })
    }
  }

  show()
  const popup = showPicker(anchor, anchor.getAttribute('aria-label'), header, list)
  popup.addEventListener('close', () => clearGap(), { once: true })
}
