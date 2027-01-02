import { canDrive, labels, splitInputs } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { drawingChoices, insertChoice, pasteChoice, pasteSourceChoice } from '../model/choices.js'
import { chain } from '../model/chain.js'
import { effectName } from '../model/effect_recipes.js'
import { freeOutput, inputTree, sourceReferences } from '../model/oscillators.js'
import { forStroke } from '../model/selection.js'
import { copyInsert, copySource } from '../model/transfer.js'
import { compareItems } from './model_comparison.js'
import { acceptChoice, audibleItem } from './audition.js'
import { clipboard, editor, strokeLabel, val } from './context.js'
import { wireAmount } from './input_list.js'
import { say } from './messages.js'
import { open, openField } from './navigation.js'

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
    return compareItems(options)
  }
  const button = menu(name, items, ...style)
  button.setAttribute('aria-haspopup', 'dialog')
  return button
}

export function moduleItem(name, choice, accepted) {
  const item = audibleItem(name, () => choice, accepted)
  if (choice.before) {
    item.before = choice.before
    item.tool.title = 'Hear ' + name + ' · ' + choice.before.name + ' before level'
    item.tool.setAttribute('aria-description', item.tool.title)
  }
  return item
}

export function insertItem(place, option) {
  const name = effectName(option)
  const choice = insertChoice(editor.session, place.owner, option, place)
  const show = (node) => open(node.id)
  if (option === 'parallel') {
    const pair = splitInputs[place.division?.type]?.ports
    const title = pair ? pair.join(' + ') : 'Two dry branches'
    return {
      ...cmd(title, () => acceptChoice(() => choice, show)),
      hint: pair ? '' : '50 / 50',
      dry: true
    }
  }
  const item = moduleItem(name, choice, show)
  if (option.processor) item.hint = labels[option.processor.kind]
  return { ...item, effect: name }
}

function inputs(n) {
  return n ? ' + ' + n + (n === 1 ? ' input' : ' inputs') : ''
}

export function copyModule(node, owner) {
  const s = editor.session
  const fx = chain.movable(node)
  const scope = s.scopeFor(node) ? s.scope : 'both'
  const tree = fx ? [] : inputTree(owner, node, true)
  const count = fx ? '' : inputs(tree.length - 1 + sourceReferences(owner, tree).length)
  const suffix = owner?.pad ? ' · ' + strokeLabel(s, scope) : ''
  return cmd('Copy ' + node.name + count + suffix, () => {
    if (fx) clipboard.processor = copyInsert(s.p, node, scope)
    else clipboard.source = copySource(s.p, owner, node, scope)
    say(node.name + ' copied')
  })
}

export function pasteDrawing(target) {
  const items = drawingChoices(editor.session, target, clipboard.processor)
  return items.map(({ name, key, choice }) =>
    moduleItem(name, choice, (m) => openField(m.id, key, false))
  )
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

export function pasteEffects(place, part, room) {
  const bundle = clipboard.processor
  if (
    !bundle ||
    !chain.accepts(part, room, chain.requirements(bundle.processor, bundle.drivers), place.source)
  )
    return []
  const items = pasteOptions(part, bundle, (name, data) =>
    moduleItem(name, pasteChoice(editor.session, place.owner, data, place), (node) => open(node.id))
  )
  // stroke names need not be unique. retain the chosen copy when moving it.
  return items.map((item, i) => ({ ...item, effect: 'paste-' + i }))
}

export function pasteSources(part, input) {
  const bundle = clipboard.source
  if (!bundle || !chain.fitsSources(part, bundle.sources)) return []
  if (input && !canDrive(bundle.sources[bundle.root], input().mode)) return []
  return pasteOptions(part, bundle, (name, data) => {
    const saved = input && freeOutput(data, data.sources[data.root])
    const depth = saved && wireAmount(input().mode, saved.depth)
    const make = () => {
      const settings = input?.()
      if (depth) settings.depth = depth.value
      return pasteSourceChoice(editor.session, part, data, settings)
    }
    return { ...audibleItem(name, make, (node) => open(node.id, true)), depth }
  })
}
