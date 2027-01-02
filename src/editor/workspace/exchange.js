import { defs, feedbackPaths, labels } from '../../knf/patch/catalog.js'
import { div, row, span } from '../fabric/elements.js'
import { optionList } from '../fabric/menu.js'
import { exchangeChoice } from '../model/choices.js'
import { exchangeFields } from '../model/exchange.js'
import { title } from '../model/patch.js'
import { inputName } from './assignments.js'
import { listening } from './audition.js'
import { editor, getSource, strokeLabel, tint } from './context.js'
import { linkMode } from './driver.js'
import { say } from './messages.js'
import { inspectModels } from './model_comparison.js'
import { moduleItem } from './module_items.js'
import { pickerButton, showPicker } from './module_picker.js'
import { browseChain } from './scroll.js'
import { showPath } from './readout.js'
import { portName } from './ports.js'

function connections(m, { wires, hits, followers, band, driver }, follows) {
  const { byId } = editor.session
  const lines = []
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
  const held = connections(m, choice, choice.disconnect && m.follows)
  const back = connections(restored.node, restored, restored.node.follows)
  const details = []
  const describe = (label, node, routes, links) => {
    if (!routes.length && !links.length) return
    details.push(label)
    for (const r of routes) details.push(inputName(r) + ' → ' + defs[node.kind][r.key].name)
    details.push(...links)
  }
  describe('Saved with ' + labels[m.kind], m, parked, held)
  describe('Restores', restored.node, restored.routes, back)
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

export function exchangeNotice(m, choice) {
  const { held, back, clears, destination } = changes(m, choice)
  const saved = held.length + choice.parked.length
  const returned = back.length + choice.restored.routes.length
  if (clears) return clears
  if (saved && returned) return 'Parks ' + saved + ' · restores ' + returned
  if (saved) return 'Parks ' + linkCount(saved)
  if (returned === 1 && destination) return '→ ' + destination
  return returned ? 'Restores ' + linkCount(returned) : ''
}

export function switchType(m, kind) {
  if (m.kind === kind) return
  const choice = exchangeChoice(editor.session, m, kind)
  const notice = exchangeNotice(m, choice)
  choice.commit()
  if (notice) say(notice)
}

function routeCount(choice) {
  const before = choice.kept.length + choice.parked.length
  const after = choice.kept.length + choice.restored.routes.length
  if (!before && !after) return ''
  const amount = before === after ? before : before + ' → ' + after
  return amount + (after === 1 ? ' route' : ' routes')
}

function fieldName(node, key) {
  const field = defs[node.kind][key]
  const option = field.options?.[node[key]]
  return typeof option === 'string' ? option : option?.name || field.name
}

function controls(node, keys, routes) {
  return keys.map((key) => {
    const tag = span('exchange-field', fieldName(node, key))
    const links = routes.filter((r) => r.key === key)
    if (links.length) {
      const stripes = links.map((r) => tint(span('stripe'), getSource(r.from)))
      tag.append(span('exchange-inputs', stripes))
      tag.title = links.map(inputName).join(' · ') + ' → ' + defs[node.kind][key].name
    }
    return tag
  })
}

function description(m, choice, change) {
  const { kept, parked, restored } = choice
  const { keep, save, restore } = exchangeFields(editor.session.p, m, choice)
  const next = restored.node
  const current = m.kind === next.kind
  const name = current ? labels[m.kind] : labels[m.kind] + ' → ' + labels[next.kind]
  const lines = []
  function line(label, node, keys, routes, extra = []) {
    if (keys.length || extra.length) lines.push({ label, node, keys, routes, extra })
  }
  if (current) {
    const linked = new Set(kept.map((r) => r.key))
    line('Routes', m, [...linked], kept)
    line(
      'Edited',
      m,
      keep.filter((key) => !linked.has(key)),
      []
    )
  } else {
    line('Keeps', m, keep, kept)
    line('Parks', m, save, parked, change.held)
    line('Restores', next, restore, restored.routes, change.back)
  }
  const drum = editor.session.local ? strokeLabel(editor.session, 'both') : ''
  const note =
    feedbackPaths[m.kind] && m.fx.length && !feedbackPaths[next.kind] ? 'FX move into series' : ''
  const scope =
    change.clears || note || (choice.before && choice.before.name + ' · Before level') || drum
  return { name, lines, scope, count: routeCount(choice) }
}

function render(header, { name, lines, scope, count }) {
  const caption = span('exchange-name', name)
  const heading = row(
    'exchange-title',
    caption,
    span('exchange-scope', scope),
    span('exchange-count', count)
  )
  const fields = lines.map(({ label, node, keys, routes, extra }) => {
    const items = controls(node, keys, routes)
    for (const text of extra) items.push(span('exchange-field', text))
    const heading = span('exchange-label', label)
    if (label === 'Parks') heading.title = 'Saved with ' + labels[node.kind]
    return row('exchange-line', heading, browseChain(row('exchange-fields', items)))
  })
  header.replaceChildren(heading, ...fields)
}

// Wide filters expose the models directly. Use the existing readout
// while the response plot shows the candidate curve.
export function inlineComparison(m, preview) {
  let clear
  return (kind, patch, info) => {
    preview(kind, patch, info)
    if (info) return
    clear?.()
    if (!kind || kind === m.kind) return
    const choice = exchangeChoice(editor.session, m, kind)
    const { lines, count, scope } = description(m, choice, changes(m, choice))
    const details = lines
      .filter((line) => line.label !== 'Keeps')
      .map(
        ({ label, node, keys, extra }) =>
          label + ' ' + [...keys.map((key) => fieldName(node, key)), ...extra].join(', ')
      )
    clear = showPath(
      span('exchange-inline', [labels[kind], count, scope, ...details].filter(Boolean).join(' · '))
    )
  }
}

// The menu and the filter selector describe the same edit. Keep the header
// fixed while moving between keys, dragged auditions and the original.
export function openExchange(anchor, m, kinds, { entries, choose, preview } = {}) {
  const name = 'Exchange ' + m.name
  const header = div('exchange-header')
  header.setAttribute('aria-live', 'polite')
  const current = kinds.indexOf(m.kind)
  let pointed = current,
    sounding,
    shown
  const loop = listening(update)

  function update() {
    const locked = loop.heard && options.findIndex((o) => o.tool === loop.heard)
    const index = sounding ?? locked ?? pointed
    if (index === shown) return
    shown = index
    render(header, options[index].description)
  }

  function compare(kind, patch, info) {
    if (!info) {
      sounding = patch ? kinds.indexOf(kind) : undefined
      update()
    }
    preview?.(kind, patch, info)
  }

  const inspect = inspectModels(m, kinds, compare)
  const options = kinds.map((kind, i) => {
    const choice = exchangeChoice(editor.session, m, kind)
    const change = changes(m, choice)
    const item = entries ? entries[i] : moduleItem(labels[kind], choice)
    if (item.trial) item.trial.loop = loop
    const icon = m.variants?.[kind] ? 'clock' : item.icon
    return {
      ...item,
      description: description(m, choice, change),
      icon,
      inspect,
      current: i === current,
      help: change.help,
      hint: change.clears
    }
  })

  function select(i) {
    dialog.close()
    if (choose) choose(i)
    else options[i].action(anchor)
  }
  function visit(item) {
    pointed = options.indexOf(item)
    update()
  }

  const list = optionList(name, options, entries ? current : null, select, {
    focus: current,
    visit,
    columns: Math.ceil(kinds.length / 11)
  })
  update()
  const rows = Math.max(...options.map((item) => item.description.lines.length))
  header.style.setProperty('--exchange-rows', rows)
  header.addEventListener('pointerover', (e) => {
    const label = e.target.closest('.exchange-field,.exchange-label')?.title
    const caption = header.querySelector('.exchange-name')
    caption.textContent = label || options[shown].description.name
  })
  header.addEventListener('pointerleave', () => {
    header.querySelector('.exchange-name').textContent = options[shown].description.name
  })

  const dialog = showPicker(anchor, name, header, list, anchor.closest('.filter-editor'))
  if (preview) dialog.addEventListener('close', () => preview(), { once: true })
  return dialog
}

export function exchangeButton(m, kinds, caption) {
  return pickerButton(
    'Exchange ' + m.name,
    caption,
    (anchor) => openExchange(anchor, m, kinds),
    'flat node-title'
  )
}
