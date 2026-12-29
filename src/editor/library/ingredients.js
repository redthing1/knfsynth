import { audioLinks, defs, feedbackPaths } from '../../knf/patch/catalog.js'
import { span, marker } from '../fabric/elements.js'
import { audioGraph } from '../model/oscillators.js'
import { groups } from '../model/groups.js'
import { bandName } from '../model/outlets.js'
import { media } from '../model/material.js'
import {
  chainNodes,
  constituents,
  wireName,
  partEnabled,
  read,
  signalChain,
  signals
} from '../model/patch.js'
import { color } from '../workspace/context.js'

export function path(p, b, pad, stroke = 'both') {
  const enabled = (scope) => partEnabled(b, p.local[b.pad + scope])
  let scope = stroke
  let label = ''
  if (pad && stroke === 'both' && enabled('A') !== enabled('B')) {
    scope = enabled('A') ? 'A' : 'B'
    label = scope === 'A' ? pad.main : pad.alt
  } else if (!enabled(stroke === 'both' ? 'A' : stroke)) label = 'Off'
  const local = pad && scope !== 'both' ? b.pad + scope : ''
  const sourceName = (id) => b.sources.find((m) => m.id === id)?.name
  const via = new Set(
    chainNodes(b.fx)
      .map((fx) => fx.driver)
      .filter(Boolean)
  )
  const graph = audioGraph(b)
  const direct = (m) =>
    (!graph.outputs(m).length && !via.has(m.id)) ||
    read(p, m, 'level', local) > 0 ||
    p.links.some((l) => l.to === m.id && l.key === 'level' && read(p, l, 'on', local))
  const series = (stages) =>
    stages
      .map((m) => {
        if (m.lanes) return '(' + m.lanes.map((lane) => series(lane.fx) || 'Dry').join(' + ') + ')'
        return m.driver ? m.name + ' ← FM ' + sourceName(m.driver) : m.name
      })
      .join(' › ')
  function mix(lane) {
    const names = groups
      .members(b, lane)
      .filter(direct)
      .map((m) => m.name)
    for (const m of groups.bandMembers(b, lane)) names.push(m.name + ' · ' + bandName(m))
    return [names.join(' + '), lane && series(lane.fx)].filter(Boolean).join(' › ')
  }

  const links = graph.edges.map(({ from, to, wire }) => {
    const mode = audioLinks[read(p, wire, 'link', local)]
    return from.name + ' ' + mode.short + ' → ' + to.name
  })
  const groupsIn = groups.mixer(b)
  const branches = groups.lanes(b).map(mix)
  const input = [mix(), ...branches.map((name) => '(' + name + ')')].filter(Boolean).join(' + ')
  const order = b.preAmp ? signalChain(b) : b.fx
  const stages = series(groupsIn ? order.slice(1) : order)
  const signal = [input, stages].filter(Boolean).join(' › ')
  const chain = [...links, signal].filter(Boolean).join('   /   ')
  return label ? label + ' · ' + chain : chain
}

export function details(data) {
  const { mods, parts = [], processor, sources, links, strokes, drivers, wires = [] } = data
  const elements = []
  function add(name, names, m) {
    if (!names.length) return
    const label = span('borrow-label', m && marker(color(m)), name)
    label.title = name
    const detail = names.join(' · ')
    const value = span('borrow-dest', detail)
    value.title = detail
    elements.push(label, value)
  }

  if (data.pad)
    add(
      'Parts',
      parts.map((b) => b.name)
    )
  const recorded = sources ? [{ sources }] : parts
  if (recorded.length)
    add(
      'Samples',
      media.recordings({ parts: recorded, local: strokes }).map((r) => r.name)
    )
  const targets = new Map()
  for (const node of [...(drivers || []), ...wires]) targets.set(node.id, [null, node])
  if (sources) {
    const graph = audioGraph({ sources, wires })
    for (const m of sources) {
      targets.set(m.id, [null, m])
      const inputs = graph.edges.filter(({ to }) => to === m)
      if (inputs.length)
        add(
          m.name,
          inputs.map(({ from, wire }) => from.name + ' ' + audioLinks[wire.link].short)
        )
    }
  }
  if (processor) {
    for (const m of chainNodes([processor])) targets.set(m.id, [null, m])
    if (processor.fx?.length)
      add(
        feedbackPaths[processor.kind],
        processor.fx.map((m) => m.name)
      )
    for (const lane of processor.lanes || [])
      add(lane.name, lane.fx.length ? lane.fx.map((m) => m.name) : ['Dry'])
  }
  for (const part of parts) for (const m of constituents(part)) targets.set(m.id, [part, m])
  for (const m of mods) targets.set(m.id, [null, m])
  for (const m of signals({ mods, bus: processor ? [processor] : [] }, true)) {
    const destinations = []
    const repeated = parts.filter((b) => b.rule === m.id)
    if (repeated.length) destinations.push('Repeat ' + repeated.map((b) => b.name).join(' + '))
    for (const link of links) {
      if (link.from !== m.id && link.via !== m.id) continue
      const [part, node] = targets.get(link.to)
      const field = defs[node.kind][link.key].name
      const prefix = link.via === m.id ? 'Scale ' : ''
      const name =
        node.kind === 'wire'
          ? wireName(targets.get(node.from)[1], targets.get(node.to)?.[1])
          : node.name
      destinations.push(prefix + [part?.name, name, field].filter(Boolean).join(' / '))
    }
    if (m.kind !== 'input' || destinations.length)
      add(m.name, destinations.length ? destinations : ['Parked'], m)
  }
  return elements
}
