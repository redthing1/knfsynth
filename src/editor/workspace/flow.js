import { div, row, span, short } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { chain } from '../model/chain.js'
import { chainNodes, incoming } from '../model/patch.js'
import { edge } from '../modules/operators.js'
import { editor, get, val } from './context.js'
import { live } from './live.js'
import { open } from './navigation.js'

function devices(b) {
  const p = editor.session.p
  const fx = chainNodes(b?.fx || p.bus).filter((m) => m.kind !== 'lane')
  return b ? [...b.sources, b.amp, ...fx] : [...fx, p.echo, p.main]
}

function shortcut(m, b) {
  const to = get(m.to)
  const label = m.name === 'Oscillator' ? 'Osc' : m.name === 'Pulse train' ? 'Pulse' : m.name
  const name = (b?.name || 'Output') + ' · ' + m.name
  const key = short(name, label, () => open(m.id), 'node-button')
  key.dataset.jump = m.id
  if (to) key.title += ' → ' + to.name
  if (m.kind === 'amp') key.title += ' · envelope before inserts, level and send after'
  if (chain.isInsert(m)) key.dataset.insert = m.id
  if (m.kind === 'parallel') {
    key.append(span('path-count', symbol('parallel'), m.lanes.length))
    key.title += ' · ' + m.lanes.map((lane) => lane.name).join(' + ')
  }
  if (m.on != null) live(key, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
  return key
}

const arrow = () => span('connector', '›')
const linked = (m, b, link = '›') => row('flow-step', span('connector', link), shortcut(m, b))

function series(list, b, continued = false) {
  return list.map((m, i) => (continued || i ? linked(m, b) : shortcut(m, b)))
}

function dry(b) {
  const mix = b.sources.filter((m) => !m.to)
  const items = mix.map((m, i) => (i ? linked(m, b, '+') : shortcut(m, b)))

  // audio inputs can still feed the sum directly. show that contribution
  // where it enters the mix, even when a modulator controls the amount.
  for (const m of b.sources.filter((m) => m.to)) {
    const modulated = incoming(editor.session.p, m.id, 'level').length > 0
    const add = linked(m, b, '+')
    items.push(
      live(add, (n) => {
        n.hidden = !(modulated || val(m, 'level') > 0)
      })
    )
  }
  return [...items, ...series([b.amp, ...b.fx], b, true)]
}

function flow(b) {
  const lane = div('quick-flow')
  for (const m of b.sources.filter((m) => m.to)) {
    const to = get(m.to)
    lane.append(row('audio-edge', shortcut(m, b), edge(m, to), shortcut(to, b)))
  }
  lane.append(div('quick-flow dry-flow', dry(b)))
  return lane
}

function outputs() {
  const { bus, echo, main } = editor.session.p
  const line = (name, list) =>
    row('flow-line', span('feed-name', name), series([...list, main], null, true))
  return [line('Dry', bus), line('Send', [echo])]
}

function sharedFlow() {
  return div('quick-flow', outputs())
}

function focusPath(b, id) {
  const p = editor.session.p
  const place = chain.locate(p, get(id))
  if (!place?.through.length) {
    const nodes = b ? dry(b) : outputs()
    return { strip: row('desk-chain', nodes), owner: b }
  }

  const parent = place.through.at(-1)
  const crumbs = place.through.flatMap(({ stage, lane }) => [
    shortcut(stage, b),
    span('connector', '/'),
    short('Go to ' + lane.name, lane.name, () => open(lane.id), 'flat path-crumb'),
    arrow()
  ])
  const strip = row('desk-chain', crumbs, series(place.fx, b))
  return { strip, owner: parent.lane }
}

function workingChain(id) {
  const m = get(id)
  if (!chain.isInsert(m)) return []
  const { fx, index, through } = chain.locate(editor.session.p, m)
  const lane = through.at(-1)
  const near = [fx[index - 1], m, fx[index + 1]].filter(Boolean)
  if (lane) near.unshift(lane.stage)
  // show the boundaries and then one processor from each return. a
  // long first path should not take every free slot on the desk.
  const heads = near.flatMap((node) =>
    node.kind === 'parallel' ? node.lanes.map((l) => l.fx[0]).filter(Boolean) : []
  )
  return [...near, ...heads]
}

export { devices, shortcut, series, flow, sharedFlow, focusPath, workingChain }
