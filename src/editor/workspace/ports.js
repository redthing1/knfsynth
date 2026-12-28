import { groups } from '../model/groups.js'
import { bandName, separated } from '../model/outlets.js'
import { revealBand } from '../modules/table/harmonic_range.js'
import { editor, harmonicSelection, outputName, part, val } from './context.js'
import { open, openDrawing, selectPad } from './navigation.js'

export function portName(m, band = false) {
  if (!band && !separated(m)) return m.name
  return outputName(m, band ? 'band' : 'rest')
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
    return ports.map((input) => ({ input, name: outputName(m, input.outlet) }))
  })
}

export function openPort(m, band = false) {
  if (!band || m.kind !== 'table') return open(m.id)
  const { pad } = part(m.id)
  if (pad && editor.session.pad !== pad) selectPad(pad)
  const { v } = harmonicSelection(m)
  const group = val(m, 'cycles').group
  if (group) revealBand(v, group)
  if (v.mode === 'Wave') v.mode = 'Level'
  openDrawing(m)
}
