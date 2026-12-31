import { audioLinks, isOscillator, limits, synths } from '../../knf/patch/catalog.js'
import { select } from '../fabric/controls.js'
import { cmd, div, row, span } from '../fabric/elements.js'
import { entries, pickerButton, showPicker } from './module_picker.js'
import { Parameter } from '../fabric/parameter.js'
import { browse } from '../library/browser.js'
import { afterSources } from '../model/patch.js'
import { sourceChoice } from '../model/choices.js'
import { inputOptions, outputsOf, wireBetween } from '../model/oscillators.js'
import { audibleItem, endAudition } from './audition.js'
import { modes } from './wire_picker.js'
import { compareItems } from './model_comparison.js'
import { pasteSources } from './module_items.js'
import { scoped } from './commands.js'
import { editor } from './context.js'
import { segments } from './controls.js'
import { editInput, open } from './navigation.js'

const roles = [{ name: 'Mix', text: 'Mix' }, ...modes]

function destination(part, targets, focus, mix) {
  const chosen =
    targets.find((m) => m.id === focus) ||
    targets.find((m) => !outputsOf(part, m).length) ||
    targets[0]
  const visible = span('source-target')
  const direct = span('mix-receiver', mix.name)
  const index = targets.indexOf(chosen)
  const choices =
    targets.length > 1
      ? new Parameter({
          name: 'Input to',
          options: targets.map((m) => m.name),
          initial: index,
          change: endAudition
        })
      : null
  const selector = choices ? select(choices, { arrows: false }) : span('mix-receiver', chosen.name)
  visible.append(direct, selector)
  return {
    visible,
    selected: () => targets[choices?.value ?? index],
    connect(on) {
      direct.hidden = on
      selector.hidden = !on
    }
  }
}

function chooseSource(anchor, part) {
  const s = editor.session
  const targets = part.sources.filter(isOscillator)
  let header
  const list = div('')
  const target = targets.length
    ? destination(part, targets, editor.view.focus, afterSources(part))
    : null
  if (target) {
    const type = segments('Add as', roles, 'Mix', (_, i) => show(i))
    header = row('add-as', type, span('connector', '→'), target.visible)
  }

  function show(index) {
    endAudition()
    const drive = index > 0
    target?.connect(drive)
    const mode = roles[index].index ?? -1
    const kinds = inputOptions(mode, drive ? undefined : synths)
    const reveal = (source) => {
      if (audioLinks[mode]?.clock) editInput(wireBetween(part, source, target.selected()).id)
      else open(source.id, true)
    }
    const options = scoped(
      kinds.map(({ kind, name }) =>
        audibleItem(
          name,
          () => sourceChoice(s, part, kind, drive ? target.selected() : null, mode),
          reveal
        )
      )
    )
    const borrow = cmd('Borrow source…', () =>
      browse('source', { part, target: drive ? target.selected() : null, mode })
    )
    const pasted = pasteSources(part, drive ? target : null, mode)
    entries(list, 'Source', compareItems([...pasted, ...options, borrow]))
  }
  show(0)
  showPicker(anchor, 'Add source to ' + part.name, header, list)
}

export function addSound(part) {
  const button = pickerButton('Add source to ' + part.name, '+ Source', (anchor) =>
    chooseSource(anchor, part)
  )
  if (part.sources.length >= limits.chain) {
    button.disabled = true
    button.title = 'No free sources'
  }
  return button
}
