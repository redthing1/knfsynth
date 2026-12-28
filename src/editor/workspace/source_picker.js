import {
  audioLinks,
  canDrive,
  labels,
  limits,
  oscillators,
  synths
} from '../../knf/patch/catalog.js'
import { select } from '../fabric/controls.js'
import { div, row, short, span } from '../fabric/elements.js'
import { optionList, popup } from '../fabric/menu.js'
import { Parameter } from '../fabric/parameter.js'
import { sourceChoice } from '../model/choices.js'
import { endAudition } from './audition.js'
import { audibleItem } from './module_items.js'
import { scoped } from './commands.js'
import { editor } from './context.js'
import { segments } from './controls.js'
import { open } from './navigation.js'

const roles = [
  { name: 'Mix', text: 'Mix' },
  ...audioLinks.map(({ name, short }) => ({ name, text: short }))
]

function destination(targets, focus) {
  const chosen = targets.find((m) => m.id === focus) || targets.find((m) => !m.to) || targets[0]
  const visible = span('source-target')
  const amp = span('mix-amp', 'Amp')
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
  visible.append(amp, selector)
  return {
    visible,
    selected: () => targets[choices?.value ?? index],
    connect(on) {
      amp.hidden = on
      selector.hidden = !on
    }
  }
}

function chooseSource(anchor, part) {
  const s = editor.session
  const targets = part.sources.filter(canDrive)
  const picker = div('source-picker')
  const list = div('')
  const target = targets.length ? destination(targets, editor.view.focus) : null
  if (target) {
    const type = segments('Add as', roles, 'Mix', (_, i) => show(i))
    picker.append(row('add-as', type, span('connector', '→'), target.visible))
  }
  picker.append(list)

  function show(index) {
    endAudition()
    const drive = index > 0
    target?.connect(drive)
    const kinds = drive ? oscillators : synths
    const choice = (i) =>
      sourceChoice(s, part, kinds[i], drive ? target.selected() : null, index - 1)
    const options = scoped(
      kinds.map((kind, i) =>
        audibleItem(
          labels[kind],
          () => choice(i),
          (source) => open(source.id, true)
        )
      )
    )
    const entries = optionList('Source', options, null, (i) => {
      dialog.close()
      options[i].action()
    })
    list.replaceChildren(entries)
  }
  show(0)
  const dialog = popup(anchor, 'Add source to ' + part.name, picker)
  list.querySelector('[tabindex="0"]').focus()
}

export function addSound(part) {
  const button = short('Add source to ' + part.name, '+ Source', () => chooseSource(button, part))
  button.setAttribute('aria-haspopup', 'dialog')
  button.setAttribute('aria-expanded', 'false')
  if (part.sources.length >= limits.chain) {
    button.disabled = true
    button.title = 'No free sources'
  }
  return button
}
