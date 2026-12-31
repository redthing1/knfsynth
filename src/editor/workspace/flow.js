import { openPort, portLink, portName } from './ports.js'
import { separated } from '../model/outlets.js'
import { div, row, span, short } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { groups } from '../model/groups.js'
import { chain } from '../model/chain.js'
import { chainNodes, pathsOf, signalChain } from '../model/patch.js'
import { hasLevel } from '../model/assignment.js'
import { oscillatorLines, audioGraph, wireBetween } from '../model/oscillators.js'
import { linkMode, modOutput, modPath, modTargets, receiving } from './driver.js'
import { branchInput } from '../modules/division.js'
import { edge, junction } from '../modules/operators.js'
import { filterLink } from '../modules/filter/input.js'
import {
  compactName,
  editor,
  get,
  part,
  partName,
  routeNames,
  selectedPort,
  val
} from './context.js'
import { signalControl } from './controls.js'
import { groupInput } from './groups.js'
import { sendLink } from './sends.js'
import { insertGap } from './insert_actions.js'
import { live } from './live.js'
import { browseChain } from './scroll.js'
import { open, openField } from './navigation.js'

function devices(b) {
  const p = editor.session.p
  const fx = chainNodes(b ? signalChain(b) : p.bus).filter((m) => m.kind !== 'lane')
  return b ? [...b.sources.flatMap((m) => [m, ...(m.modFx || [])]), ...fx] : [...fx, p.main]
}

function shortcut(m, b, band = false, describe = false) {
  const to = b?.wires?.filter((w) => w.from === m.id && w.to).map((w) => get(w.to).name)
  const label = separated(m) ? portName(m, band) : compactName(m)
  const name = (b ? b.name + ' · ' : '') + portName(m, band)
  const key = short(name, label, () => openPort(m, band), 'node-button')
  portLink(key, m, band)
  if (to?.length) key.title += ' → ' + to.join(' + ')
  if (m.follows) key.title += ' · Tuned from ' + get(m.follows).name
  if (m.kind === 'amp') key.title = 'Drag to move envelope'
  if (chain.reorderable(m)) key.dataset.insert = m.id
  if (chain.isMixer(m)) {
    const branches = describe && routeNames(m)
    if (branches) {
      key.replaceChildren(span('path-count', symbol('parallel')), span('branch-list', branches))
    } else key.append(span('path-count', symbol('parallel'), m.lanes.length))
    key.title = routeNames(m) || name
  }
  if (m.on != null) live(key, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
  return key
}

const arrow = () => span('connector', '›')
const linked = (m, b, link = '›') => row('flow-step', span('connector', link), shortcut(m, b))

function outputLevel(b, source) {
  const m = source || b.amp
  const label = source ? compactName(source) + ' · Direct' : 'Part out'
  const name = b.name + ' · ' + (source ? label : 'Level after inserts')
  const button = short(name, label, () => openField(m.id, 'level'), 'node-button')
  button.dataset.listen = (source || b).id
  return signalControl(button, m, 'level')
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
  if (!list.length) return []
  const [edge, ...inner] = path
  const p = editor.session.p
  // mod taps and returns can start midway through the underlying chain.
  const first = chain.locate(p, list[0])
  const owner = first?.through.at(-1)?.lane || b
  const before = (m, i) => {
    if (m.kind === 'groups') return arrow()
    if (m.kind === 'main') return insertGap(null, p.bus.length, m)
    return insertGap(owner, first.index + i, m, first.source)
  }
  return list.flatMap((m, i) => {
    const current = edge?.stage === m
    const button = shortcut(m, b, false, !current)
    const copy =
      m.kind === 'groups' &&
      !b &&
      !m.lanes.some((lane) => groups.members(editor.session.p, lane).length)
    const node =
      continued || i
        ? row('flow-step', copy ? span('connector', '+') : before(m, i), button)
        : button
    if (!current) return node
    const { lane } = edge
    if (lane === m) {
      const back = short('Back to ' + m.name, '↻', () => open(m.id), 'flat join')
      return [node, ...series(lane.fx, b, true, inner), back]
    }
    return [
      node,
      laneLink(lane),
      m.kind === 'parallel' && branchInput(lane, m),
      ...lanePath(lane, b, inner),
      join(m)
    ]
  })
}

function lanePath(lane, b, inner) {
  return [...series(lane.fx, b, true, inner), insertGap(lane, lane.fx.length)]
}

function drive(b, from, to, shared = null) {
  const fx = modPath(from, wireBetween(b, from, to))
  const steps = shared == null ? series(fx, b, true) : series(fx.slice(shared), b)
  return [...steps, edge(from, to)]
}

function filterFeed(b, source, fx) {
  return [
    shortcut(source, b),
    ...series(modPath(source, fx), b, true),
    filterLink(source, fx),
    shortcut(fx, b)
  ]
}

function feedPath(b, steps, plus, shared = null) {
  const nodes = []
  for (const [i, { node, inputs }] of steps.entries()) {
    if (!i && shared != null) continue
    const from = steps[i - 1]?.node
    const lead = !from
      ? plus && span('connector', '+')
      : drive(b, from, node, i === 1 ? shared : null)
    const choose = inputs.length > 1 && junction(node, inputs)
    nodes.push(row('flow-step', lead, shortcut(node, b), choose))
  }
  return nodes
}

// write the common signal once. a clock can leave the same oscillator
// without passing through its processors.
function sourcePaths(b, outputs, lines) {
  const feeds = new Map()
  for (const m of outputs) {
    const steps = lines.byOutput.get(m)
    const source = steps?.[0].node
    const shared = steps?.[1] && !linkMode(wireBetween(b, source, steps[1].node)).clock
    const key = shared ? source : m
    if (!feeds.has(key)) feeds.set(key, [])
    if (steps) feeds.get(key).push(steps)
  }

  const items = []
  for (const [head, paths] of feeds) {
    if (paths.length === 1) {
      items.push(...feedPath(b, paths[0], items.length > 0))
      continue
    }
    if (!paths.length) {
      items.push(items.length ? linked(head, b, '+') : shortcut(head, b))
      continue
    }
    items.push(...feedPath(b, paths[0].slice(0, 1), items.length > 0))
    const stages = paths.map((steps) => modPath(head, wireBetween(b, head, steps[1].node)))
    const common = stages.reduce((a, b) => (a.length <= b.length ? a : b))
    const taps = paths.map((steps) => row('flow-tap', feedPath(b, steps, false, common.length)))
    items.push(...series(common, b, true), row('flow-fan', taps))
  }
  return items
}

function voices(b, lines, members = b.sources, bands = []) {
  const driving = new Set(
    chainNodes(b.fx)
      .map((m) => m.driver)
      .filter(Boolean)
  )
  const direct = (m) =>
    lines.graph.outputs(m).length ||
    (driving.has(m.id) && !lines.byOutput.has(m) && members.length > 1)
  const items = sourcePaths(
    b,
    members.filter((m) => !direct(m)),
    lines
  )

  for (const m of bands) {
    if (items.length) items.push(span('connector', '+'))
    items.push(shortcut(m, b, true))
  }

  // a connected oscillator may also contribute directly to the sum.
  for (const m of members.filter(direct)) {
    const add = lines.graph.outputs(m).length
      ? row('flow-step', items.length > 0 && span('connector', '+'), outputLevel(b, m))
      : items.length
        ? linked(m, b, '+')
        : shortcut(m, b)
    items.push(
      live(add, (n) => {
        n.classList.toggle('silent-direct', !hasLevel(editor.session, m))
      })
    )
  }
  return items
}

// show the actual input of each path. summing every oscillator on the
// left would imply a signal enters a filter that it never touches.
function dry(b, lines, focus, branches = []) {
  const groupsIn = groups.mixer(b)
  const chain = signalChain(b)
  if (!groupsIn) {
    const effects = series(chain, b, true, branches)
    if (focus) return [...voices(b, lines), ...effects]
    return [...voices(b, lines), row('flow-line processing', effects)]
  }

  // the rail names the sources once. the desk follows their separate outputs.
  if (!focus) {
    const summary = shortcut(groupsIn, b)
    summary.replaceChildren(span('path-count', symbol('parallel')), 'Paths')
    return [
      ...voices(b, lines, b.sources, b.sources.filter(separated)),
      row('flow-step', arrow(), summary),
      ...series(chain.slice(1), b, true)
    ]
  }

  const items = []
  const [first, ...inner] = branches
  const inside = first?.stage === groupsIn
  const active = inside ? first.lane : groups.destination(b, focus, selectedPort(focus))
  for (const lane of groupsIn.lanes) {
    const members = groups.members(b, lane),
      bands = groups.bandMembers(b, lane)
    if (items.length) items.push(span('connector', '+'))
    if (members.length || bands.length) items.push(...voices(b, lines, members, bands), arrow())
    items.push(laneLink(lane))
    if (lane === active || groupsIn.lanes.length === 1)
      items.push(...series(lane.fx, b, true, lane === active ? inner : []))
  }
  const direct = groups.members(b),
    kept = groups.bandMembers(b)
  if (direct.length || kept.length)
    items.push(span('connector', '+'), ...voices(b, lines, direct, kept))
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
    else link.dataset.listen = b.id
    nodes.push(arrow(), link)
    if (expanded && lane) nodes.push(...lanePath(lane, null), join(mixer))
  }
  if (!expanded) return nodes

  const shared = mixer ? p.bus.slice(1) : p.bus
  nodes.push(...series([...shared, p.main], null, true))
  return row('flow-line to-shared', span('feed-name', 'Shared'), nodes)
}

function sends(b) {
  if (!b.sends?.length) return []
  return b.sends.map((send) => row('flow-line to-send', sendLink(send)))
}

function flow(b) {
  const lane = div('quick-flow')
  const lines = oscillatorLines(b)
  for (const { from: m, to } of lines.branches) {
    lane.append(row('audio-edge', shortcut(m, b), drive(b, m, to), shortcut(to, b)))
  }
  for (const fx of chainNodes(b.fx)) {
    if (!fx.driver) continue
    const source = get(fx.driver)
    lane.append(row('audio-edge', filterFeed(b, source, fx)))
  }
  lane.append(div('quick-flow dry-flow', dry(b, lines), destination(b, false), sends(b)))
  return lane
}

function outputs(path = [], send) {
  const { bus, main } = editor.session.p
  const stages = [...bus, main]
  const first = path[0]
  if (first?.stage.kind !== 'groups')
    return [row('flow-line', span('feed-name', 'Parts'), series(stages, null, true, path))]

  // a sent copy skips everything before its own return.
  const { lane, stage } = first
  const input = send ? sendLink(send, true) : groupInput(lane)
  const rest = stages.slice(stages.indexOf(stage) + 1)
  return [
    row(
      'flow-line',
      input,
      arrow(),
      laneLink(lane),
      lanePath(lane, null, path.slice(1)),
      join(stage),
      series(rest, null, true)
    )
  ]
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
    const source = chain.modSource(b, target) || target
    for (const fx of chainNodes(b.fx)) {
      if (fx.driver && (fx === target || fx.driver === source.id))
        strip.append(row('flow-line fm-pair', filterFeed(b, get(fx.driver), fx)))
    }
    if (source.modFx?.length && !modTargets(source, source.modFx.at(-1)).length)
      strip.append(
        row(
          'flow-line fm-pair',
          shortcut(source, b),
          series(source.modFx, b, true),
          span('connector', '›', modOutput(source))
        )
      )
    strip.append(...dry(b, oscillatorLines(b, source), source, path))
    if (b.fx.length) strip.append(insertGap(b, signalChain(b).length), outputLevel(b))
    strip.append(destination(b, true), ...sends(b))
  } else strip.append(...outputs(path, target.kind === 'feed' ? target : null))
  return browseChain(strip)
}

function sourceChain(id, m) {
  const b = part(id)
  if (!b?.sources.includes(m)) return []
  const outlets = selectedPort(m) === 'band' ? ['band', 'rest'] : ['rest', 'band']
  const lanes = outlets.map((port) => groups.destination(b, m, port)).filter(Boolean)
  const route = lanes.length ? [groups.mixer(b), ...lanes.flatMap((lane) => lane.fx)] : []
  const driven = chainNodes(b.fx).filter((fx) => fx.driver === m.id)
  const graph = audioGraph(b)
  const upstream = graph.inputs(m).flatMap((source) => {
    const wire = wireBetween(b, source, m)
    return [source, ...modPath(source, wire)]
  })
  return [...upstream, m, ...(m.modFx || []), ...graph.outputs(m), ...driven, ...route]
}

function branchNeighbours(order, index) {
  const near = [order[index]]
  for (let d = 1; near.length < order.length; d++) {
    if (index >= d) near.push(order[index - d])
    if (index + d < order.length) near.push(order[index + d])
  }
  return near
}

function workingChain(id, panel) {
  const s = editor.session
  const m = get(panel)
  if (!chain.isInsert(m) && m.kind !== 'amp') return { near: sourceChain(id, m), path: [] }

  const active = s.laneFor(id)
  const place = chain.locate(s.p, active || m)
  const { order, index, through, source } = place
  if (source)
    return { near: [source, m, ...modTargets(source, m).map(receiving), ...order], path: [] }

  // a selected row leads with its input. inside the row, stay close to
  // the chosen processor even when it is the last one on a long branch.
  const lane = through.at(-1)
  let near
  if (active) near = [m, ...active.fx]
  else if (lane?.stage.kind === 'parallel' && !chain.isMixer(m))
    near = branchNeighbours(order, index)
  else near = [order[index - 1], m, order[index + 1]].filter(Boolean)

  if (lane) {
    near.unshift(lane.stage)
    if (lane.stage.kind === 'groups' && part(id))
      near.push(...groups.members(part(id), lane.lane), ...groups.bandMembers(part(id), lane.lane))
  }
  const connection = active || (lane?.stage.kind === 'groups' && lane.lane)
  if (connection && !part(connection.id)) {
    const wires = groups.connections(s.p, connection)
    const from = get(id).kind === 'feed' ? get(id) : wires.length === 1 ? wires[0] : null
    // give the return and its first effect priority over the sending stage.
    if (from) near.splice(2, 0, groups.origin(part(from.id), from))
    const position = s.p.bus.indexOf(lane?.stage || m)
    near.push(s.p.bus[position + 1] || s.p.main)
  }

  // show the boundaries and then one processor from each return. a
  // long first path should not take every free slot on the desk.
  if (m.driver) {
    const input = get(m.driver)
    near.unshift(input, ...modPath(input, m))
  }
  const heads = near.flatMap((node) =>
    pathsOf(node)
      .map((l) => l.fx[0])
      .filter(Boolean)
  )
  return { near: [...near, ...heads], path: active ? [...through, place] : through }
}

export { devices, shortcut, outputLevel, series, flow, sharedFlow, focusPath, workingChain }
