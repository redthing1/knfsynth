import { openPort, portName } from './ports.js'
import { separated } from '../model/outlets.js'
import { div, row, span, short } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { groups } from '../model/groups.js'
import { chain } from '../model/chain.js'
import { chainNodes, signalChain } from '../model/patch.js'
import { hasLevel } from '../model/assignment.js'
import { oscillatorPath, inputsOf } from '../model/oscillators.js'
import { edge, junction } from '../modules/operators.js'
import { filterLink } from '../modules/filter/input.js'
import { compactName, editor, get, part, partName, val } from './context.js'
import { groupInput } from './groups.js'
import { live } from './live.js'
import { browseChain } from './scroll.js'
import { open, openField } from './navigation.js'

function devices(b) {
  const p = editor.session.p
  const fx = chainNodes(b ? signalChain(b) : p.bus).filter((m) => m.kind !== 'lane')
  return b ? [...b.sources, ...fx] : [...fx, p.echo, p.main]
}

function routeNames(stage) {
  const names = stage.lanes.map((lane) => lane.name)
  if (names.some((n) => /^Branch [0-9]+$/.test(n))) return ''
  const all = names.join(' + ')
  return all.length <= 28 ? all : names[0] + ' +' + (names.length - 1)
}

function shortcut(m, b, band = false, describe = false) {
  const to = get(m.to)
  const label = separated(m) ? portName(m, band) : compactName(m)
  const name = (b?.name || 'Output') + ' · ' + portName(m, band)
  const key = short(name, label, () => openPort(m, band), 'node-button')
  key.dataset.jump = m.id
  if (to) key.title += ' → ' + to.name
  if (m.follows) key.title += ' · Tuned from ' + get(m.follows).name
  if (m.kind === 'amp')
    key.title += ' · drag to move the envelope · level and sends stay at the end'
  if (chain.reorderable(m)) key.dataset.insert = m.id
  if (chain.isMixer(m)) {
    const branches = describe && m.kind === 'parallel' && routeNames(m)
    if (branches) {
      key.replaceChildren(span('path-count', symbol('parallel')), span('branch-list', branches))
    } else key.append(span('path-count', symbol('parallel'), m.lanes.length))
    key.title += ' · ' + m.lanes.map((lane) => lane.name).join(' + ')
  }
  if (m.on != null) live(key, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
  return key
}

const arrow = () => span('connector', '›')
const linked = (m, b, link = '›') => row('flow-step', span('connector', link), shortcut(m, b))

function outputLevel(b) {
  return short(
    'Open ' + b.name + ' level and send',
    'Level',
    () => openField(b.amp.id, 'level'),
    'node-button'
  )
}

function join(stage) {
  const button = short(
    'Rejoin ' + stage.name + ' · open mixer',
    'Join',
    () => open(stage.id),
    'flat join'
  )
  button.prepend(symbol('merge'))
  button.dataset.join = stage.id
  button.dataset.side = 'after'
  return button
}

function laneLink(lane) {
  const link = short('Go to ' + lane.name, lane.name, () => open(lane.id), 'flat path-crumb')
  link.dataset.lane = lane.id
  return live(link, (n) => n.classList.toggle('bypassed', !val(lane, 'on')))
}

// expand only the branch under the player's hand. each return belongs
// immediately before the next processor in its parent chain.
function series(list, b, continued = false, path = []) {
  const [edge, ...inner] = path
  return list.flatMap((m, i) => {
    const current = edge?.stage === m
    const button = shortcut(m, b, false, !current)
    const node = continued || i ? row('flow-step', arrow(), button) : button
    if (!current) return node
    const { lane } = edge
    return [node, laneLink(lane), ...series(lane.fx, b, true, inner), join(m)]
  })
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

function voices(b, focus, members = b.sources, bands = []) {
  const path = oscillatorPath(b, focus)
  const end = path.at(-1)?.node
  const driving = new Set(
    chainNodes(b.fx)
      .map((m) => m.driver)
      .filter(Boolean)
  )
  const direct = (m) => m.to || (driving.has(m.id) && members.length > 1)
  const items = []
  for (const m of members) {
    if (direct(m)) continue
    if (m === end) {
      if (items.length) items.push(span('connector', '+'))
      items.push(...feedPath(b, path))
    } else items.push(items.length ? linked(m, b, '+') : shortcut(m, b))
  }

  for (const m of bands) {
    if (items.length) items.push(span('connector', '+'))
    items.push(shortcut(m, b, true))
  }

  // a connected oscillator may also contribute directly to the sum.
  for (const m of members.filter(direct)) {
    const add =
      focus && path.some((step) => step.node === m)
        ? row(
            'flow-step',
            items.length && span('connector', '+'),
            short(
              b.name + ' · ' + m.name + ' · Direct',
              m.name + ' · Direct',
              () => openField(m.id, 'level'),
              'node-button'
            )
          )
        : items.length
          ? linked(m, b, '+')
          : shortcut(m, b)
    items.push(
      live(add, (n) => {
        n.hidden = !hasLevel(editor.session, m)
      })
    )
  }
  return items
}

// show the actual input of each path. summing every oscillator on the
// left would imply a signal enters a filter that it never touches.
function dry(b, focus, branches = []) {
  const groupsIn = groups.mixer(b)
  const chain = signalChain(b)
  if (!groupsIn) return [...voices(b, focus), ...series(chain, b, true, branches)]

  // the rail names the sources once. the desk follows their separate outputs.
  if (!focus) {
    const summary = shortcut(groupsIn, b)
    summary.replaceChildren(span('path-count', symbol('parallel')), 'Paths')
    return [...voices(b), row('flow-step', arrow(), summary), ...series(chain.slice(1), b, true)]
  }

  const items = []
  const [first, ...inner] = branches
  const inside = first?.stage === groupsIn
  const active = inside ? first.lane : groups.destination(b, focus || {})
  for (const lane of groupsIn.lanes) {
    const members = groups.members(b, lane),
      bands = groups.bandMembers(b, lane)
    if (items.length) items.push(span('connector', '+'))
    if (members.length || bands.length) items.push(...voices(b, focus, members, bands), arrow())
    items.push(laneLink(lane))
    if (lane === active || groupsIn.lanes.length === 1)
      items.push(...series(lane.fx, b, true, lane === active ? inner : []))
  }
  const direct = groups.members(b),
    kept = groups.bandMembers(b)
  if (direct.length || kept.length)
    items.push(span('connector', '+'), ...voices(b, focus, direct, kept))
  if (direct.length || kept.length || groupsIn.lanes.length > 1) items.push(join(groupsIn))
  items.push(...series(chain.slice(1), b, true, inside ? [] : branches))
  return items
}

function destination(b, expanded) {
  const p = editor.session.p
  const mixer = groups.mixer(p)
  const nodes = []
  if (mixer) {
    const lane = groups.destination(p, b)
    const target = lane?.name || 'Direct'
    const link = short(
      b.name + ' → ' + target,
      target,
      () => open(lane?.id || mixer.id),
      'node-button output-link'
    )
    if (lane) link.dataset.lane = lane.id
    nodes.push(arrow(), link)
    if (expanded && lane) nodes.push(...series(lane.fx, null, true), join(mixer))
  }
  if (!expanded) return nodes

  const shared = mixer ? p.bus.slice(1) : p.bus
  nodes.push(...series([...shared, p.main], null, true))
  return row('flow-line to-shared', span('feed-name', 'Shared'), nodes)
}

function sends(b, expanded) {
  const inputs = (b.sends || []).map((m) => {
    const lane = get(m.to)
    const send = short(
      b.name + ' · Send to ' + lane.name,
      lane.name,
      () => open(m.id),
      'node-button send-link'
    )
    send.dataset.feed = m.id
    return live(send, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
  })
  const line = row('flow-line to-send', span('feed-name', 'Send'), inputs)
  if (!expanded) return inputs.length ? line : null

  const echo = shortcut(editor.session.p.echo)
  echo.classList.add('send-link')
  line.append(echo)
  return live(line, (n) => {
    const s = editor.session
    echo.hidden =
      !hasLevel(s, b.amp, 'send') &&
      !b.sources.some((m) => m.kind === 'wave' && hasLevel(s, m, 'high'))
    n.hidden = !inputs.length && echo.hidden
  })
}

function flow(b) {
  const lane = div('quick-flow')
  for (const m of b.sources.filter((m) => m.to)) {
    const to = get(m.to)
    lane.append(row('audio-edge', shortcut(m, b), edge(m, to), shortcut(to, b)))
  }
  for (const fx of chainNodes(b.fx)) {
    if (!fx.driver) continue
    const source = get(fx.driver)
    lane.append(row('audio-edge', shortcut(source, b), filterLink(source, fx), shortcut(fx, b)))
  }
  lane.append(div('quick-flow dry-flow', dry(b), destination(b, false), sends(b, false)))
  return lane
}

function outputs(path = [], send) {
  const { bus, echo, main } = editor.session.p
  const name = groups.mixer(editor.session.p) ? 'Parts' : 'Dry'
  let input = span('feed-name', name)
  if (send) {
    const from = part(send.id)
    input = short(
      'Open ' + partName(from),
      from.name + ' · Send',
      () => open(from.amp.id),
      'node-button send-link'
    )
    input.dataset.feed = send.id
    live(input, (n) => n.classList.toggle('bypassed', !val(send, 'on')))
  } else if (path[0]?.stage.kind === 'groups') input = groupInput(path[0].lane)
  const primary = row('flow-line', input, series([...bus, main], null, true, path))
  if (path.length) return [primary]
  const aux = row('flow-line', span('feed-name', 'Send'), series([echo, main], null, true))
  return [primary, aux]
}

function sharedFlow() {
  return div('quick-flow', outputs())
}

function focusPath(b, id) {
  const target = get(id)
  const s = editor.session
  const path = chain.path(s.p, s.laneFor(id) || target)
  const strip = row('desk-items')
  if (b) {
    for (const fx of chainNodes(b.fx)) {
      if (fx.driver && (fx === target || fx.driver === target.id)) {
        const source = get(fx.driver)
        strip.append(
          row('flow-line fm-pair', shortcut(source, b), filterLink(source, fx), shortcut(fx, b))
        )
      }
    }
    strip.append(...dry(b, target, path))
    if (b.fx.length) strip.append(arrow(), outputLevel(b))
    strip.append(destination(b, true), sends(b, true))
  } else strip.append(...outputs(path, target.kind === 'feed' ? target : null))
  return browseChain(strip)
}

function workingChain(id) {
  const m = get(editor.session.panelId(id))
  if (!chain.isInsert(m) && m.kind !== 'amp') {
    const b = part(id)
    if (!b?.sources.includes(m)) return []
    const lane = groups.destination(b, m)
    const band = groups.bandTarget(b, m)
    const route = lane || band ? [groups.mixer(b), ...(lane?.fx || []), ...(band?.fx || [])] : []
    const driven = chainNodes(b.fx).filter((fx) => fx.driver === m.id)
    return [...inputsOf(b, m), m, get(m.to), ...driven, ...route].filter(Boolean)
  }
  const { order, index, through } = chain.locate(editor.session.p, m)
  const lane = through.at(-1)
  const active = editor.session.laneFor(id)
  const near = active ? [m, ...active.fx] : [order[index - 1], m, order[index + 1]].filter(Boolean)
  if (lane) {
    near.unshift(lane.stage)
    if (lane.stage.kind === 'groups' && part(id))
      near.push(...groups.members(part(id), lane.lane), ...groups.bandMembers(part(id), lane.lane))
  }
  // show the boundaries and then one processor from each return. a
  // long first path should not take every free slot on the desk.
  if (m.driver) near.unshift(get(m.driver))
  const heads = near.flatMap((node) =>
    chain.isMixer(node) ? node.lanes.map((l) => l.fx[0]).filter(Boolean) : []
  )
  return [...near, ...heads]
}

export { devices, shortcut, outputLevel, series, flow, sharedFlow, focusPath, workingChain }
