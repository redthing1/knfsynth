import { audioLinks, labels } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { exchangeChoice, insertChoice, pasteChoice } from '../model/choices.js'
import { title } from '../model/patch.js'
import { audition, endAudition } from './audition.js'
import { editor, val } from './context.js'
import { say } from './messages.js'
import { open } from './navigation.js'

export function moduleMenu(name, build, ...style) {
  const items = () => {
    const options = build()
    const first = options[0]
    if (first?.before) {
      first.heading = row(
        'module-listen',
        span('', first.before.name + ' · Before level'),
        symbol('headphones')
      )
    }
    return options
  }
  const button = menu(name, items, ...style)
  button.setAttribute('aria-haspopup', 'dialog')
  return button
}

const report = (error) => say(error.message)

function accept(make, accepted) {
  endAudition()
  try {
    const result = make().commit()
    accepted?.(result)
  } catch (error) {
    report(error)
  }
}

export function audibleItem(name, make, accepted) {
  const trial = audition(() => make().hear(), report, 'Hear ' + name)
  return { name, tool: trial.button, action: () => accept(make, accepted) }
}

function moduleItem(name, choice, accepted) {
  const item = audibleItem(name, () => choice, accepted)
  if (choice.before) {
    item.before = choice.before
    item.tool.title = 'Hear ' + name + ' · ' + choice.before.name + ' before level'
    item.tool.setAttribute('aria-description', item.tool.title)
  }
  return item
}

export function insertItem(target, kind) {
  const name = labels[kind]
  const choice = insertChoice(editor.session, target, kind)
  const show = (node) => open(node.id)
  if (kind === 'parallel') return cmd(name, () => accept(() => choice, show))
  return moduleItem(name, choice, show)
}

export function pasteItem(target, name, bundle) {
  const choice = pasteChoice(editor.session, target, bundle)
  const item = moduleItem(name, choice, (node) => open(node.id))
  const n = bundle.mods.length
  if (n) {
    item.hint = '+' + n + (n === 1 ? ' mod' : ' mods')
    item.help = 'Independent copy · ' + bundle.mods.map((m) => m.name).join(', ')
  }
  return item
}

function changes(m, { parked, inputs, output }) {
  const held = parked.map((route) => title(editor.session.p, route))
  const link = (source) =>
    source.name +
    ' · ' +
    audioLinks[val(source, 'link')].short +
    ' → ' +
    editor.session.byId.get(source.to).name
  for (const source of inputs) held.push(link(source))
  if (output) held.push(link(m))
  const count = held.length
  const hint = count ? 'Parks ' + count + (count === 1 ? ' link' : ' links') : ''
  const help = count ? ['Saved with ' + labels[m.kind], ...held].join('\n') : ''
  return { hint, help }
}

export function exchangeItem(m, kind) {
  const choice = exchangeChoice(editor.session, m, kind)
  const item = moduleItem(labels[kind], choice)
  const icon = m.variants?.[kind] ? 'clock' : ''
  return { ...item, current: kind === m.kind, icon, ...changes(m, choice) }
}

export function switchType(m, kind) {
  if (m.kind === kind) return
  const previous = labels[m.kind]
  const choice = exchangeChoice(editor.session, m, kind)
  const { hint } = changes(m, choice)
  choice.commit()
  if (hint) say(hint + ' with ' + previous)
}
