import {
  audioLinks,
  canDrive,
  feedbackPaths,
  labels,
  splitInputs
} from '../../knf/patch/catalog.js'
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
import { inputTree, sourceReferences } from '../model/oscillators.js'
import { forStroke } from '../model/selection.js'
import { copyInsert, copySource } from '../model/transfer.js'
import { title } from '../model/patch.js'
import { inspectModels } from './model_comparison.js'
import { acceptChoice, audibleItem } from './audition.js'
import { clipboard, editor, strokeLabel, val } from './context.js'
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
    return options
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
  const name = option.processor?.name || labels[option]
  const choice = insertChoice(editor.session, place.owner, option, place)
  const show = (node) => open(node.id)
  if (option === 'parallel') {
    const pair = splitInputs[place.division?.type]?.ports
    const title = pair ? pair.join(' + ') : 'Two dry branches'
    return { ...cmd(title, () => acceptChoice(() => choice, show)), hint: pair ? '' : '50 / 50' }
  }
  const item = moduleItem(name, choice, show)
  if (option.processor) {
    const { fx, lanes } = option.processor
    const describe = (stages) => stages.map((m) => labels[m.kind]).join(' + ')
    item.hint = lanes
      ? lanes.map((lane) => describe(lane.fx)).join(' ∥ ')
      : describe([option.processor, ...fx])
  }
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

export function pasteSources(part, target, mode) {
  const bundle = clipboard.source
  if (!bundle || !chain.fitsSources(part, bundle.sources)) return []
  if (target && !canDrive(bundle.sources[bundle.root])) return []
  return pasteOptions(part, bundle, (name, data) =>
    audibleItem(
      name,
      () => pasteSourceChoice(editor.session, part, data, target?.selected(), mode),
      (node) => open(node.id, true)
    )
  )
}

function changes(m, { parked, wires, followers, disconnect, band, driver }) {
  const held = parked.map((route) => title(editor.session.p, route))
  for (const { from, to, wire } of wires)
    held.push(from.name + ' · ' + audioLinks[val(wire, 'link')].short + ' → ' + to.name)
  if (disconnect && m.follows)
    held.push(m.name + ' follows ' + editor.session.byId.get(m.follows).name)
  for (const node of followers) held.push(node.name + ' follows ' + m.name)
  if (driver) held.push(driver.name + ' · FM → ' + m.name)
  if (band)
    held.push(portName(m, true) + ' → ' + (editor.session.byId.get(m.bandOutput)?.name || 'Direct'))
  const count = held.length
  const hint = count ? linkCount(count) : ''
  const help = count ? ['Saved with ' + labels[m.kind], ...held].join('\n') : ''
  return { hint, help }
}

const linkCount = (count) => count + (count === 1 ? ' link' : ' links')

export function exchangeItems(m, types) {
  const inspect = inspectModels(m, types)
  const options = types.map((kind) => {
    const choice = exchangeChoice(editor.session, m, kind)
    const item = moduleItem(labels[kind], choice)
    const detail = changes(m, choice)
    return { ...item, inspect, current: kind === m.kind, ...detail }
  })

  // a model-specific assignment often stays behind on every exchange.
  // label it once beside its owner. keep exceptions beside each alternative.
  const others = options.filter((o) => !o.current)
  if (feedbackPaths[m.kind] && m.fx.length)
    options[0].heading = row('module-listen', span('', 'Outside a loop, FX move into series'))
  if (others[0]?.hint && others.every((o) => o.help === others[0].help)) {
    const current = options.find((o) => o.current)
    current.hint = others[0].hint + ' saved here'
    current.help = others[0].help
    for (const o of others) o.hint = ''
  }
  for (const [i, item] of options.entries()) {
    const saved = m.variants?.[types[i]]
    if (item.hint && !item.current) item.hint = 'Parks ' + item.hint
    if (!saved) continue
    item.icon = 'clock'
    const band = editor.session.byId.get(saved.bandOutput)
    if (band) item.hint = '→ ' + band.name
    else if (saved.parked.length && !item.hint)
      item.hint = 'Restores ' + linkCount(saved.parked.length)
  }
  return options
}

export function switchType(m, kind) {
  if (m.kind === kind) return
  const previous = labels[m.kind]
  const choice = exchangeChoice(editor.session, m, kind)
  const { hint } = changes(m, choice)
  choice.commit()
  if (hint) say(previous + ' keeps ' + hint)
}
