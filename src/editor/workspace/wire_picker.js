import { audioLinks, canDrive, isImpactSource, limits } from '../../knf/patch/catalog.js'
import { cmd, row, span } from '../fabric/elements.js'
import { extensionChoice, feedChoice } from '../model/choices.js'
import {
  acceptsDriver,
  canFeed,
  freeOutput,
  inputOptions,
  matchesOutlet,
  wireBetween
} from '../model/oscillators.js'
import { filterDestinations } from '../modules/filter/input.js'
import { grainDestinations } from '../modules/grain_input.js'
import { audibleItem } from './audition.js'
import { editor, get, part, playsHits, val } from './context.js'
import { scoped } from './commands.js'
import { segments } from './controls.js'
import { inputList, wireAmount } from './input_list.js'
import { editInput, open, openField } from './navigation.js'
import { say } from './messages.js'
import { pickerButton, showPicker } from './module_picker.js'

// keep the clock choices together without changing saved link numbers.
const linksByMode = audioLinks.map(({ name, short }, index) => ({ name, text: short, index }))
const clock = (m) => !!audioLinks[m.index].clock
export const modes = [...linksByMode].sort((a, b) => clock(a) - clock(b))

export const modesFor = (source) => modes.filter((m) => canDrive(source, m.index))

export function addTarget(m) {
  return pickerButton('Add target of ' + m.name, '+ Target', (anchor) =>
    wirePicker(anchor, m, false)
  )
}

// pick either end from the same pool, whether it already exists or needs building.
export function wirePicker(anchor, pivot, input, move) {
  const owner = part(pivot.id)
  const s = editor.session
  const name = (input ? 'Input to ' : 'Target of ') + pivot.name
  const inputs = inputList(name)

  function reveal(item) {
    const wire =
      item.kind === 'wire'
        ? item
        : input
          ? wireBetween(owner, item, pivot)
          : wireBetween(owner, pivot, item)
    if (audioLinks[val(wire, 'link')].clock) {
      if (editor.view.together?.receiver !== wire.id) editInput(wire.id)
      return
    }
    if (editor.view.together?.receiver && editor.view.together.ids.includes(pivot.id))
      editInput(wire.id)
    openField(wire.id, 'depth', false, pivot.id)
  }

  function endpoints(index, depth) {
    const existing = []
    for (const m of owner.sources) {
      const [from, to] = input ? [m, pivot] : [pivot, m]
      if (!canFeed(owner, from, to, index)) continue
      const current = wireBetween(owner, from, to)
      if (current && (current !== move || matchesOutlet(current, from))) continue
      if (move && !acceptsDriver(s.p, from, move)) continue
      const saved = !move && freeOutput(owner, from)
      const amount = saved ? wireAmount(index, s.val(saved, 'depth')) : depth
      const choice = () =>
        feedChoice(s, from, to, move ? { move } : { mode: index, depth: amount.value })
      const item = audibleItem(current ? 'Use ' + m.name : m.name, choice, reveal)
      existing.push({ ...item, endpoint: m.id, depth: amount })
    }
    const options = scoped(existing, !move)
    const endpoint = move && get(input ? move.from : move.to)
    if (endpoint) options.unshift(cmd('Edit ' + endpoint.name, () => open(endpoint.id)))
    if (owner.sources.length < limits.chain) {
      const kinds = inputOptions(input ? index : null).filter(
        (item) => !input || !move || acceptsDriver(s.p, item, move)
      )
      const add = kinds.map(({ kind, name }) => {
        const make = () =>
          extensionChoice(s, owner, pivot, kind, { input, move, mode: index, depth: depth?.value })
        return { ...audibleItem('+ ' + name, make, reveal), endpoint: kind }
      })
      if (add.length) add[0].separate = true
      options.push(...scoped(add, !move))
    }
    if (!input && !move && audioLinks[index].id === 'frequency') {
      const filters = filterDestinations(pivot)
      if (filters.length) filters[0].separate = true
      options.push(...scoped(filters))
    }
    return options
  }

  const links = move ? [linksByMode[val(move, 'link')]] : input ? modes : modesFor(pivot)
  const tabs = links.map((mode) => {
    const depth = move ? null : inputs.amount(mode.index)
    return { ...mode, depth, items: endpoints(mode.index, depth) }
  })
  if (!input && !move && isImpactSource(pivot))
    tabs.push({ name: 'Hits', items: grainDestinations(pivot) })
  const choices = tabs.filter((tab) => tab.items.length)
  if (!choices.length) return say('No available connections')
  function show(i) {
    const { items, depth } = choices[i]
    inputs.show(items, depth)
  }
  const struck = !input && !move && (isImpactSource(pivot) || playsHits(pivot))
  const ring = struck && choices.find((tab) => audioLinks[tab.index]?.id === 'ring')
  const first = ring || choices[0]
  const type =
    choices.length === 1
      ? first.name
      : segments('Connection', choices, first.name, (_, i) => show(i))
  const header = row('add-as routing-head', span('from', name), type)
  show(choices.indexOf(first))
  showPicker(anchor, name, header, inputs.list)
}
