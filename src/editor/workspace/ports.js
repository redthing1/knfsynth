import { groups } from '../model/groups.js'
import { bandName, restName, separated, outletName } from '../model/outlets.js'
import { revealBand } from '../modules/table/harmonic_range.js'
import { harmonicSelection, tableGroupName, val } from './context.js'
import { open, openDrawing } from './navigation.js'

// routing is shared across strokes. the harmonics feeding a path can differ.
export function portName(m, band = false) {
  if (!band && !separated(m)) return m.name
  const name = band ? bandName(m) : restName(m)
  const detail = band && m.kind === 'table' ? tableGroupName(m, true) : name
  return m.name + ' · ' + detail
}

export function inputPorts(owner) {
  return groups.children(owner).flatMap((node) => {
    const main = { node, name: portName(node), output: node.output }
    if (!separated(node)) return [main]
    const band = { node, name: portName(node, true), band: true, output: node.bandOutput }
    return [main, band]
  })
}

export function sendPorts(b) {
  return b.sources.flatMap((m) => {
    const ports = [{ from: m.id }]
    if (bandName(m) && (m.kind !== 'table' || val(m, 'cycles').group))
      for (const outlet of ['band', 'rest']) ports.push({ from: m.id, outlet })

    // a band can be temporarily missing after an exchange.
    for (const send of b.sends || [])
      if (send.from === m.id && !ports.some((p) => p.outlet === send.outlet))
        ports.push({ from: m.id, outlet: send.outlet })
    return ports.map((input) => ({ input, name: outletName(m, input.outlet) }))
  })
}

export function openPort(m, band = false) {
  if (!band || m.kind !== 'table') return open(m.id)
  const { v } = harmonicSelection(m)
  const group = val(m, 'cycles').group
  if (group) revealBand(v, group)
  if (v.mode === 'Wave') v.mode = 'Level'
  openDrawing(m)
}
