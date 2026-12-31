import { audioLinks, limits } from '../../knf/patch/catalog.js'
import { cmd, div, row, span } from '../fabric/elements.js'
import { extensionChoice, feedChoice } from '../model/choices.js'
import { canFeed, inputOptions, wireBetween } from '../model/oscillators.js'
import { audibleItem, endAudition } from './audition.js'
import { editor, get, part, val } from './context.js'
import { scoped } from './commands.js'
import { segments } from './controls.js'
import { editInput, open, openField } from './navigation.js'
import { say } from './messages.js'
import { entries, showPicker } from './module_picker.js'

export const modes = audioLinks.map(({ name, short }) => ({ name, text: short }))

// pick either end from the same pool, whether it already exists or needs building.
export function wirePicker(anchor, pivot, input, move) {
  const owner = part(pivot.id)
  const s = editor.session
  const name = (input ? 'Input to ' : 'Target of ') + pivot.name
  const list = div('')
  const mode = move ? val(move, 'link') : 0
  const type = move
    ? modes[mode].name
    : segments('Connection', modes, modes[mode].name, (_, i) => show(i))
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
      if (!canFeed(owner, from, to) || wireBetween(owner, from, to)) continue
      const choice = () => feedChoice(s, from, to, move ? undefined : index, move)
      existing.push(audibleItem(m.name, choice, reveal))
    }
    const options = scoped(existing, !move)
    const endpoint = move && get(input ? move.from : move.to)
    if (endpoint) options.unshift(cmd('Edit ' + endpoint.name, () => open(endpoint.id)))
    if (owner.sources.length < limits.chain) {
      const kinds = inputOptions(input ? index : null)
      const add = kinds.map(({ kind, name }) =>
        audibleItem(
          '+ ' + name,
          () => extensionChoice(s, owner, pivot, kind, input, index, move),
          reveal
        )
      )
      add[0].separate = true
      options.push(...scoped(add, !move))
    }
    if (!options.length) return false
    entries(list, name, options)
    return true
  }
  if (show(mode)) showPicker(anchor, name, header, list)
  else say('No free oscillators')
}
