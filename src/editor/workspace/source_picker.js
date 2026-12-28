import {
  audioLinks,
  canDrive,
  labels,
  limits,
  oscillators,
  synths
} from '../../knf/patch/catalog.js'
import { select } from '../fabric/controls.js'
import { cmd, div, row, short, span } from '../fabric/elements.js'
import { optionList, popup } from '../fabric/menu.js'
import { Parameter } from '../fabric/parameter.js'
import { browse } from '../library/browser.js'
import { feedChoice, sourceChoice } from '../model/choices.js'
import { inputUnits } from '../model/oscillators.js'
import { endAudition } from './audition.js'
import { audibleItem, pasteSources } from './module_items.js'
import { scoped } from './commands.js'
import { editor, strokeLabel } from './context.js'
import { segments } from './controls.js'
import { open } from './navigation.js'

const roles = [
  { name: 'Mix', text: 'Mix' },
  ...audioLinks.map(({ name, short }) => ({ name, text: short }))
]

function destination(targets, focus, change = endAudition) {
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
          change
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

function entries(list, name, options) {
  const items = optionList(name, options, null, (i) => {
    list.closest('dialog').close()
    options[i].action()
  })
  list.replaceChildren(items)
}

function showPicker(anchor, name, header, list) {
  popup(anchor, name, div('source-picker', header, list))
  list.querySelector('[tabindex="0"]').focus()
}

function chooseSource(anchor, part) {
  const s = editor.session
  const targets = part.sources.filter(canDrive)
  let header
  const list = div('')
  const target = targets.length ? destination(targets, editor.view.focus) : null
  if (target) {
    const type = segments('Add as', roles, 'Mix', (_, i) => show(i))
    header = row('add-as', type, span('connector', '→'), target.visible)
  }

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
    const borrow = cmd('Borrow source…', () =>
      browse('source', { part, target: drive ? target.selected() : null, mode: index - 1 })
    )
    entries(list, 'Source', [
      ...pasteSources(part, drive ? target : null, index - 1),
      ...options,
      borrow
    ])
  }
  show(0)
  showPicker(anchor, 'Add source to ' + part.name, header, list)
}

function pickerButton(label, text, open, style) {
  const button = short(label, text, () => open(button), style)
  button.setAttribute('aria-haspopup', 'dialog')
  button.setAttribute('aria-expanded', 'false')
  return button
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

function chooseRoute(anchor, source, targets, related) {
  const s = editor.session
  const target = destination(targets, source.to, show)
  target.connect(true)
  const heading = row(
    'add-as routing-head',
    span('from', source.name),
    span('connector', '→'),
    target.visible
  )
  const detail =
    s.local && row('route-scope', 'Target · both strokes', span('', 'Mode · ' + strokeLabel(s)))
  const list = div('')

  function show() {
    endAudition()
    const to = target.selected()
    const current = source.to === to.id
    const depth = s.param(source, 'depth')
    const options = audioLinks.map((mode, i) => {
      const item = audibleItem(mode.name, () => feedChoice(s, source, to, i))
      item.current = current && s.val(source, 'link') === i
      item.hint = depth.secondary(depth.value, inputUnits(i)) || depth.format()
      return item
    })
    const direct = audibleItem('Mix only', () => feedChoice(s, source, null))
    direct.hint = 'Direct ' + s.param(source, 'level').format()
    direct.current = !source.to
    options.push(direct)
    if (current && s.local && s.has(source, 'link')) {
      const shared = audioLinks[source.link].name
      options.push(cmd('Use shared ' + shared, () => s.clearLocal(source, 'link')))
    }
    entries(list, 'Oscillator routing', [...options, ...related()])
  }
  show()
  showPicker(anchor, 'Route ' + source.name, [heading, detail], list)
}

export function routingButton(source, targets, related) {
  return pickerButton(
    'Oscillator routing',
    'Mix',
    (anchor) => chooseRoute(anchor, source, targets, related),
    'key feed'
  )
}
