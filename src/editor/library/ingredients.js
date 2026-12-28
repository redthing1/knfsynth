import { audioLinks, fixed, defs } from '../../knf/patch/catalog.js'
import { span, marker } from '../fabric/elements.js'
import { media } from '../model/material.js'
import { chainNodes, constituents, partEnabled, read } from '../model/patch.js'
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
  const mode = (source) => audioLinks[read(p, source, 'link', local)].short
  const operators = b.sources
    .filter((m) => m.to)
    .map((m) => m.name + ' ' + mode(m) + ' → ' + b.sources.find((t) => t.id === m.to).name)
  const dry = b.sources
    .filter((m) => !m.to)
    .map((m) => m.name)
    .join(' + ')
  const input = operators.length ? operators.join(' · ') : dry
  const chain = [input, ...b.fx.map((m) => m.name)].join(' › ')
  return label ? label + ' · ' + chain : chain
}

export function details(data) {
  const { mods, parts = [], processor, sources, links, strokes } = data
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
  if (sources) {
    for (const m of sources) {
      targets.set(m.id, [null, m])
      const inputs = sources.filter((input) => input.to === m.id)
      if (inputs.length)
        add(
          m.name,
          inputs.map((input) => input.name + ' ' + audioLinks[input.link].short)
        )
    }
  }
  if (processor) {
    for (const m of chainNodes([processor])) targets.set(m.id, [null, m])
    for (const lane of processor.lanes || [])
      add(lane.name, lane.fx.length ? lane.fx.map((m) => m.name) : ['Dry'])
  }
  for (const part of parts) for (const m of constituents(part)) targets.set(m.id, [part, m])
  for (const m of mods) targets.set(m.id, [null, m])
  for (const m of [...mods, ...fixed]) {
    const destinations = []
    const repeated = parts.filter((b) => b.rule === m.id)
    if (repeated.length) destinations.push('Repeat ' + repeated.map((b) => b.name).join(' + '))
    for (const link of links) {
      if (link.from !== m.id && link.via !== m.id) continue
      const [part, node] = targets.get(link.to)
      const field = defs[node.kind][link.key].name
      const prefix = link.via === m.id ? 'Scale ' : ''
      destinations.push(prefix + [part?.name, node.name, field].filter(Boolean).join(' / '))
    }
    if (m.kind !== 'input' || destinations.length)
      add(m.name, destinations.length ? destinations : ['Parked'], m)
  }
  return elements
}
