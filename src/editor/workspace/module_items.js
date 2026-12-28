import { audioLinks, canDrive, labels, limits } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { exchangeChoice, insertChoice, pasteChoice, pasteSourceChoice } from '../model/choices.js'
import { chain } from '../model/chain.js'
import { inputTree, pitchReferences } from '../model/oscillators.js'
import { forStroke } from '../model/selection.js'
import { copyInsert, copySource } from '../model/transfer.js'
import { title } from '../model/patch.js'
import { audition, endAudition } from './audition.js'
import { clipboard, editor, strokeLabel, val } from './context.js'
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

export function insertItem(target, kind, index) {
  const name = labels[kind]
  const choice = insertChoice(editor.session, target, kind, index)
  const show = (node) => open(node.id)
  if (kind === 'parallel')
    return { ...cmd(name, () => accept(() => choice, show)), hint: '2 branches · 50/50' }
  return moduleItem(name, choice, show)
}

function inputs(n) {
  return n ? ' + ' + n + (n === 1 ? ' input' : ' inputs') : ''
}

export function copyModule(node, owner) {
  const s = editor.session
  const fx = chain.movable(node)
  const scope = s.scopeFor(node) ? s.scope : 'both'
  const tree = fx ? [] : inputTree(owner, node)
  const count = fx ? '' : inputs(tree.length - 1 + pitchReferences(owner, tree).length)
  const suffix = owner?.pad ? ' · ' + strokeLabel(s, scope) : ''
  return cmd('Copy ' + node.name + count + suffix, () => {
    if (fx) clipboard.processor = copyInsert(s.p, node, scope)
    else clipboard.source = copySource(s.p, owner, node, scope)
    const destination = !fx ? '+ Source' : chain.stereoOnly(node) ? 'Shared → + FX' : '+ FX'
    say(node.name + ' copied · paste from ' + destination)
  })
}

function pasteOptions(part, bundle, build) {
  const s = editor.session
  const local = part?.pad && s.local
  const name =
    'Paste ' +
    (bundle.processor?.name ?? bundle.sources[bundle.root].name + inputs(bundle.sources.length - 1))
  function item(label, data) {
    const option = build(label, data)
    const n = data.mods.length
    if (n) {
      option.hint = '+' + n + (n === 1 ? ' mod' : ' mods')
      option.help = 'Independent copy · ' + data.mods.map((m) => m.name).join(', ')
    }
    return option
  }
  if (!bundle.strokeNames || (part?.pad && !local)) {
    const label = local ? name + ' · ' + strokeLabel(s) : name
    return [item(label, bundle)]
  }
  const suffix = local ? ' → ' + strokeLabel(s) : ''
  return bundle.strokeNames.map((stroke, i) =>
    item(name + ' · ' + stroke + suffix, forStroke(bundle, i ? 'B' : 'A'))
  )
}

export function pasteEffects(owner, part, index, room) {
  const bundle = clipboard.processor
  if (!bundle || !chain.accepts(part, room, chain.requirements(bundle.processor))) return []
  return pasteOptions(part, bundle, (name, data) =>
    moduleItem(name, pasteChoice(editor.session, owner, data, index), (node) => open(node.id))
  )
}

export function pasteSources(part, target, mode) {
  const bundle = clipboard.source
  if (!bundle || bundle.sources.length + part.sources.length > limits.chain) return []
  if (target && !canDrive(bundle.sources[bundle.root])) return []
  return pasteOptions(part, bundle, (name, data) =>
    audibleItem(
      name,
      () => pasteSourceChoice(editor.session, part, data, target?.selected(), mode),
      (node) => open(node.id, true)
    )
  )
}

function changes(m, { parked, inputs, output, followers, disconnect }) {
  const held = parked.map((route) => title(editor.session.p, route))
  const link = (source) =>
    source.name +
    ' · ' +
    audioLinks[val(source, 'link')].short +
    ' → ' +
    editor.session.byId.get(source.to).name
  for (const source of inputs) held.push(link(source))
  if (output) held.push(link(m))
  if (disconnect && m.follows)
    held.push(m.name + ' follows ' + editor.session.byId.get(m.follows).name)
  for (const node of followers) held.push(node.name + ' follows ' + m.name)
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
