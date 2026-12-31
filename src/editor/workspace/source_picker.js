import { audioLinks, isOscillator, limits, synths } from '../../knf/patch/catalog.js'
import { select } from '../fabric/controls.js'
import { cmd, row, span } from '../fabric/elements.js'
import { pickerButton, showPicker } from './module_picker.js'
import { Parameter } from '../fabric/parameter.js'
import { browse } from '../library/browser.js'
import { afterSources } from '../model/patch.js'
import { sourceChoice } from '../model/choices.js'
import { inputOptions, outputsOf, wireBetween } from '../model/oscillators.js'
import { audibleItem } from './audition.js'
import { modes } from './wire_picker.js'
import { inputList } from './input_list.js'
import { pasteSources } from './module_items.js'
import { scoped } from './commands.js'
import { editor } from './context.js'
import { segments } from './controls.js'
import { editInput, open } from './navigation.js'

const roles = [{ name: 'Mix', text: 'Mix' }, ...modes]

function destination(targets, focus, mix, change) {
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
          change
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
  const inputs = inputList('Source')
  const target = targets.length
    ? destination(targets, editor.view.focus, afterSources(part), inputs.refresh)
    : null
  if (target) {
    const type = segments('Add as', roles, 'Mix', (_, i) => show(i))
    header = row('add-as', type, span('connector', '→'), target.visible)
  }

  function show(index) {
    const drive = index > 0
    target?.connect(drive)
    const mode = roles[index].index ?? -1
    const kinds = inputOptions(mode, drive ? undefined : synths)
    const depth = drive && inputs.amount(mode)
    const input = () => ({
      target: target.selected(),
      mode,
      depth: depth.value === depth.initial ? undefined : depth.value
    })
    const reveal = (source) => {
      if (audioLinks[mode]?.clock) editInput(wireBetween(part, source, target.selected()).id)
      else open(source.id, true)
    }
    const options = scoped(
      kinds.map(({ kind, name }) => {
        const make = () => sourceChoice(s, part, kind, drive ? input() : undefined)
        return { ...audibleItem(name, make, reveal), endpoint: kind }
      })
    )
    const borrow = cmd('Borrow source…', () => browse('source', { part, ...(drive && input()) }))
    const pasted = pasteSources(part, drive ? input : null)
    inputs.show([...pasted, ...options, borrow], depth)
  }
  show(0)
  showPicker(anchor, 'Add source to ' + part.name, header, inputs.list)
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
