import { feedbackPaths } from '../../../knf/patch/catalog.js'
import { button, row, span } from '../../fabric/elements.js'
import { fmt } from '../../fabric/parameter.js'
import { chain } from '../../model/chain.js'
import { outlets } from '../../model/outlets.js'
import { editor, get, routeNames, sendName, val } from '../context.js'
import { modOutput } from '../driver.js'
import { groupSources } from '../groups.js'
import { inputPorts, portName } from '../ports.js'

function origin(part) {
  if (!part) return 'Dry sum'
  const ports = outlets(part.sources)
  if (ports.length === 1) return portName(ports[0].node)
  return ports.length === 2 ? 'Both' : 'Sum'
}

function outputName(node) {
  return node && chain.isMixer(node) ? node.name + ' join' : node?.name
}

function incoming(node, part) {
  if (!node || !chain.isMixer(node)) return node?.name
  if (node.kind === 'groups') {
    if (chain.sourceLanes(editor.session.p, part)) return origin(part)
    if (inputPorts(part || editor.session.p).some((port) => !port.output)) return outputName(node)
  }
  return routeNames(node) || outputName(node)
}

function laneInput(p, part, stage, lane) {
  if (stage.kind === 'parallel') {
    const input = val(lane, 'input')
    return input ? editor.session.branchInputs(stage)[input] : undefined
  }
  if (stage.kind !== 'groups') return stage.name
  const { members, sent, name } = groupSources(part || p, lane)
  return !members.length && sent.length === 1 ? sendName(sent[0]) : name
}

// a split at the head of a full-band branch inherits its parent's input.
function splitInput(p, stage, moving) {
  let step = chain.locate(p, stage)
  const { through, part } = step
  for (let i = through.length - 1; ; i--) {
    const { order, index } = step
    const skip = moving && order[index - 1] === moving
    const prior = order[index - (skip ? 2 : 1)]
    if (prior) return incoming(prior, part)
    if (i < 0) return origin(part)
    step = through[i]
    const source = laneInput(p, part, step.stage, step.lane)
    if (source) return source
  }
}

// name the two sides of the gap as the player hears them.
function neighbours(place, part, moving) {
  const { owner, index, band, source, pin } = place
  const p = editor.session.p
  if (owner?.kind === 'parallel') return [splitInput(p, owner), outputName(owner)]
  if (part?.sources.includes(owner)) {
    return [portName(owner, band), origin(part)]
  }

  const order = moving?.order || chain.orderAt(p, place)
  const gap = index ?? order.length
  if (source)
    return [order[gap - 1]?.name || source.name, order[gap]?.name || modOutput(source, pin)]
  const lane = owner?.kind === 'lane'
  const input = order[gap - 1]
  let left = incoming(input, part) || origin(part)
  if (feedbackPaths[owner?.kind]) return [input ? left : owner.name, order[gap]?.name || 'Feedback']
  if (lane && !input) {
    const { stage } = chain.locate(p, owner)
    left = laneInput(p, part, stage, owner) || splitInput(p, stage, moving?.node)
  }
  const end = lane
    ? chain.sourceLanes(p, part)?.has(owner)
      ? origin(part)
      : owner.name + ' level'
    : part
      ? part.name + ' out'
      : p.main.name
  const next = order[gap]
  return [left, next?.kind === 'parallel' ? next.name + ' split' : next?.name || end]
}

export function positionOf(node) {
  const { p } = editor.session
  const at = chain.locate(p, node)
  if (!at) return
  if (at.lane) {
    const [input] = neighbours({ owner: at.lane, index: 0 }, at.part)
    return [input, outputName(at.stage)]
  }
  const { part, source, index, owner, order } = at
  return neighbours({ owner, index, source }, part, {
    node,
    order: order.filter((m) => m !== node)
  })
}

function neighbour(name) {
  const text = span('fx-neighbour', name)
  text.title = name
  return text
}

function signalLine([from, to], middle, processors = []) {
  const edge = () => span('connector', '›')
  const steps = processors.length
    ? [neighbour(processors.map((m) => m.name).join(' › ')), edge()]
    : []
  return row('fx-route', neighbour(from), edge(), middle, edge(), steps, neighbour(to))
}

export function sendLine(send) {
  const lane = get(send.to)
  const gain = val(send, 'on') ? fmt(val(send, 'level')) + '%' : 'Off'
  const path = [lane, ...lane.fx].map((m) => m.name).join(' › ')
  return row(
    'fx-route',
    neighbour(sendName(send)),
    span('control-value', '↗ ' + gain),
    neighbour(path)
  )
}

function stepControls(index, first, last, move, label) {
  if (last <= first) return
  function step(delta, icon) {
    const next = index + delta
    const disabled = next < first || next > last
    return button(label(delta, disabled), { icon, disabled, action: () => move(next, delta) })
  }
  return { earlier: step(-1, 'prev'), later: step(1, 'next') }
}

function gapControls(order, index, move) {
  const first = Number(order[0]?.kind === 'groups')
  return stepControls(index, first, order.length, move, (delta, disabled) => {
    if (delta < 0) return disabled ? 'Earlier' : 'Earlier · before ' + order[index - 1].name
    return disabled ? 'Later' : 'Later · after ' + order[index].name
  })
}

function pathNames({ owner, parent, stage, source, newLane, band }) {
  const { p, owners } = editor.session
  const part = owners.get(owner?.id)
  if (newLane) return [parent?.name, owner.name, '+ ' + newLane].filter(Boolean)
  if (source) return [source.name, 'Mod FX']
  if (part?.sources.includes(owner)) return [portName(owner, band) + ' only']
  if (owner?.kind === 'lane') {
    const sources = chain.sourceLanes(p, part)
    if (sources?.has(owner)) return [sources.get(owner).name + ' only']
  }
  if (owner?.kind === 'parallel') return [parent?.name, owner.name, '+ Branch'].filter(Boolean)
  const feedback = feedbackPaths[owner?.kind]
  if (feedback) return [parent?.name, owner.name, feedback].filter(Boolean)
  return [parent?.name, stage?.name, owner?.name || 'Shared'].filter(Boolean)
}

export {
  gapControls,
  neighbour,
  neighbours,
  outputName,
  pathNames,
  signalLine,
  splitInput,
  stepControls
}
