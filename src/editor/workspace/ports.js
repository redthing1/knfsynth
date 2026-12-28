import { groups } from '../model/groups.js'
import { bandName, restName, separated } from '../model/outlets.js'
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

export function openPort(m, band = false) {
  if (!band || m.kind !== 'table') return open(m.id)
  const { v } = harmonicSelection(m)
  const group = val(m, 'cycles').group
  if (group) revealBand(v, group)
  if (v.mode === 'Wave') v.mode = 'Level'
  openDrawing(m)
}
