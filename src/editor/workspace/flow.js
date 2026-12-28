import { div, row, span, short } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { groups } from '../model/groups.js'
import { chain } from '../model/chain.js'
import { chainNodes } from '../model/patch.js'
import { hasDirect } from '../model/assignment.js'
import { oscillatorPath, inputsOf } from '../model/oscillators.js'
import { edge, junction } from '../modules/operators.js'
import { editor, get, part, val } from './context.js'
import { live } from './live.js'
import { open, openField } from './navigation.js'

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
  if (chain.movable(m)) key.dataset.insert = m.id
  if (chain.isMixer(m)) {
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

function feedPath(b, steps) {
  const line = []
  for (const [i, { node, inputs }] of steps.entries()) {
    if (i) line.push(edge(steps[i - 1].node, node))
    line.push(shortcut(node, b))
    if (inputs.length > 1) line.push(junction(node, inputs))
  }
  return line
}

function dry(b, focus) {
  const path = oscillatorPath(b, focus)
  const end = path.at(-1)?.node
  const items = []
  for (const m of b.sources) {
    if (m.to) continue
    if (m === end) {
      if (items.length) items.push(span('connector', '+'))
      items.push(...feedPath(b, path))
    } else items.push(items.length ? linked(m, b, '+') : shortcut(m, b))
  }

  // a connected oscillator may also contribute directly to the sum.
  for (const m of b.sources.filter((m) => m.to)) {
    const add =
      focus && path.some((step) => step.node === m)
        ? row(
            'flow-step',
            span('connector', '+'),
            short(
              b.name + ' · ' + m.name + ' · Direct',
              m.name + ' · Direct',
              () => openField(m.id, 'level'),
              'node-button'
            )
          )
        : linked(m, b, '+')
    items.push(
      live(add, (n) => {
        n.hidden = !hasDirect(editor.session, m)
      })
    )
  }
  items.push(...series([b.amp, ...b.fx], b, true))
  const mixer = groups.mixer(editor.session.p)
  if (mixer) {
    const lane = groups.destination(editor.session.p, b)
    const target = lane?.name || 'Direct'
    const link = short(
      b.name + ' → ' + target,
      target,
      () => open(lane?.fx[0]?.id || lane?.id || mixer.id),
      'node-button output-link'
    )
    items.push(row('flow-step', arrow(), link))
  }
  return items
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
  return [line(groups.mixer(editor.session.p) ? 'Parts' : 'Dry', bus), line('Send', [echo])]
}

function sharedFlow() {
  return div('quick-flow', outputs())
}

function focusPath(b, id) {
  const p = editor.session.p
  const place = chain.locate(p, get(id))
  if (!place?.through.length) {
    const nodes = b ? dry(b, get(id)) : outputs()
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
  if (!chain.isInsert(m)) {
    const b = part(id)
    if (!b?.sources.includes(m)) return []
    return [...inputsOf(b, m), m, get(m.to)].filter(Boolean)
  }
  const { fx, index, through } = chain.locate(editor.session.p, m)
  const lane = through.at(-1)
  const near = [fx[index - 1], m, fx[index + 1]].filter(Boolean)
  if (lane) near.unshift(lane.stage)
  // show the boundaries and then one processor from each return. a
  // long first path should not take every free slot on the desk.
  const heads = near.flatMap((node) =>
    chain.isMixer(node) ? node.lanes.map((l) => l.fx[0]).filter(Boolean) : []
  )
  return [...near, ...heads]
}

export { devices, shortcut, series, flow, sharedFlow, focusPath, workingChain }
