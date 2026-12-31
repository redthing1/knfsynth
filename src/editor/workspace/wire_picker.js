import { audioLinks, canDrive, limits } from '../../knf/patch/catalog.js'
import { cmd, div, row, span } from '../fabric/elements.js'
import { extensionChoice, feedChoice } from '../model/choices.js'
import {
  acceptsDriver,
  canFeed,
  inputOptions,
  matchesOutlet,
  wireBetween
} from '../model/oscillators.js'
import { audibleItem, endAudition } from './audition.js'
import { editor, get, part, val } from './context.js'
import { scoped } from './commands.js'
import { segments } from './controls.js'
import { editInput, open, openField } from './navigation.js'
import { say } from './messages.js'
import { entries, pickerButton, showPicker } from './module_picker.js'

export const modes = audioLinks.map(({ name, short }, index) => ({ name, text: short, index }))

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
  const list = div('')
  const mode = move ? val(move, 'link') : 0
  const choices = input ? modes : modesFor(pivot)
  const type = move
    ? modes[mode].name
    : segments('Connection', choices, modes[mode].name, (_, i) => show(choices[i].index))
  const header = row('add-as routing-head', span('from', name), type)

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

  function show(index) {
    endAudition()
    const existing = []
    for (const m of owner.sources) {
      const [from, to] = input ? [m, pivot] : [pivot, m]
      if (!canFeed(owner, from, to, index)) continue
      const current = wireBetween(owner, from, to)
      if (current && (current !== move || matchesOutlet(current, from))) continue
      if (move && !acceptsDriver(s.p, from, move)) continue
      const choice = () => feedChoice(s, from, to, move ? undefined : index, move)
      existing.push(audibleItem(current ? 'Use ' + m.name : m.name, choice, reveal))
    }
    const options = scoped(existing, !move)
    const endpoint = move && get(input ? move.from : move.to)
    if (endpoint) options.unshift(cmd('Edit ' + endpoint.name, () => open(endpoint.id)))
    if (owner.sources.length < limits.chain) {
      const kinds = inputOptions(input ? index : null).filter(
        (item) => !input || !move || acceptsDriver(s.p, item, move)
      )
      const add = kinds.map(({ kind, name }) =>
        audibleItem(
          '+ ' + name,
          () => extensionChoice(s, owner, pivot, kind, input, index, move),
          reveal
        )
      )
      if (add.length) add[0].separate = true
      options.push(...scoped(add, !move))
    }
    if (!options.length) return false
    entries(list, name, options)
    return true
  }
  if (show(mode)) showPicker(anchor, name, header, list)
  else say('No available connections')
}
