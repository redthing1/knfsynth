import { canDrive, feedbackPaths, labels, splitInputs } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import {
  drawingChoices,
  exchangeChoice,
  insertChoice,
  pasteChoice,
  pasteSourceChoice
} from '../model/choices.js'
import { chain } from '../model/chain.js'
import { effectName } from '../model/effect_recipes.js'
import { freeOutput, inputTree, sourceReferences } from '../model/oscillators.js'
import { forStroke } from '../model/selection.js'
import { copyInsert, copySource } from '../model/transfer.js'
import { spec, title } from '../model/patch.js'
import { compareItems, inspectModels } from './model_comparison.js'
import { acceptChoice, audibleItem } from './audition.js'
import { clipboard, editor, getSource, strokeLabel, val } from './context.js'
import { linkMode } from './driver.js'
import { wireAmount } from './input_list.js'
import { say } from './messages.js'
import { open, openField } from './navigation.js'
import { portName } from './ports.js'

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

function connections(m, routes, { wires, hits, followers, band, driver }, follows) {
  const { p, byId } = editor.session
  const lines = routes.map((r) => getSource(r.from).name + ' → ' + spec(p, m, r.key).name)
  for (const { from, to, wire } of wires)
    lines.push(from.name + ' · ' + linkMode(wire).short + ' → ' + to.name)
  for (const { from, to } of hits) lines.push(from.name + ' · Hits → ' + to.name)
  if (follows) lines.push(m.name + ' follows ' + byId.get(follows).name)
  for (const node of followers) lines.push(node.name + ' follows ' + m.name)
  if (driver) lines.push(driver.name + ' · FM → ' + m.name)
  if (band) lines.push(portName(m, true) + ' → ' + (byId.get(m.bandOutput)?.name || 'Direct'))
  return lines
}

const linkCount = (count) => count + (count === 1 ? ' link' : ' links')

function changes(m, choice) {
  const { parked, restored, released } = choice
  const held = connections(m, parked, choice, choice.disconnect && m.follows)
  const back = connections(restored.node, restored.routes, restored, restored.node.follows)
  const details = []
  if (held.length) details.push('Saved with ' + labels[m.kind], ...held)
  if (back.length) details.push('Restores', ...back)
  for (const { slot, node, key } of released)
    details.push('Clears host slot ' + slot + ' · ' + title(editor.session.p, node, key))

  const destination = restored.band && editor.session.byId.get(restored.node.bandOutput)?.name
  const slots = released.map((r) => r.slot)
  const clears =
    slots.length > 3
      ? 'Clears ' + slots.length + ' host slots'
      : slots.length
        ? 'Clears host ' + slots.join(', ')
        : ''
  return { held, back, clears, destination, help: details.join('\n') }
}

function hint({ held, back, clears, destination }, common) {
  if (clears) return clears
  if (!common && held.length) {
    if (back.length) return 'Parks ' + held.length + ' · restores ' + back.length
    return 'Parks ' + linkCount(held.length)
  }
  if (back.length === 1 && destination) return '→ ' + destination
  return back.length ? 'Restores ' + linkCount(back.length) : ''
}

export function exchangeItems(m, types) {
  const inspect = inspectModels(m, types)
  const options = types.map((kind) => {
    const choice = exchangeChoice(editor.session, m, kind)
    const item = moduleItem(labels[kind], choice)
    const change = changes(m, choice)
    const icon = m.variants?.[kind] ? 'clock' : item.icon
    return { ...item, inspect, icon, current: kind === m.kind, change, help: change.help }
  })

  // when every alternative parks the same links, label their owner once.
  const others = options.filter((o) => !o.current)
  const held = others[0]?.change.held
  const owner = held?.join('\n')
  const common = owner && others.every((o) => o.change.held.join('\n') === owner)
  for (const o of options) {
    if (!o.current) o.hint = hint(o.change, common)
    else if (common) {
      o.hint = linkCount(held.length) + ' saved here'
      o.help = owner
    }
  }
  if (feedbackPaths[m.kind] && m.fx.length)
    options[0].heading = row('module-listen', span('', 'Outside a loop, FX move into series'))
  return options
}

export function exchangeNotice(m, choice) {
  return hint(changes(m, choice))
}

export function switchType(m, kind) {
  if (m.kind === kind) return
  const choice = exchangeChoice(editor.session, m, kind)
  const notice = exchangeNotice(m, choice)
  choice.commit()
  if (notice) say(notice)
}
