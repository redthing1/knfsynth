import { hasPeakBand } from '../../knf/patch/catalog.js'
import { groups } from '../model/groups.js'
import { separated } from '../model/outlets.js'
import { revealBand } from '../modules/table/harmonic_range.js'
import { editor, harmonicSelection, hasBand, offerBand, outputName, part, val } from './context.js'
import { selected } from './focus.js'
import { followBand } from './listening.js'
import { refresh } from './live.js'
import { open, openDrawing, openField, selectPad } from './navigation.js'

export function portName(m, band = false) {
  if (!band && !separated(m)) return m.name
  return outputName(m, band ? 'band' : 'rest')
}

export function portLink(button, m, band) {
  button.dataset.jump = m.id
  if (separated(m)) button.dataset.outlet = band ? 'band' : 'rest'
  return button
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
    if (offerBand(m)) {
      for (const outlet of ['band', 'rest']) ports.push({ from: m.id, outlet })
    }

    // a band can be temporarily missing after an exchange.
    for (const send of b.sends || [])
      if (send.from === m.id && !ports.some((p) => p.outlet === send.outlet))
        ports.push({ from: m.id, outlet: send.outlet })
    return ports.map((input) => ({ input, name: outputName(m, input.outlet) }))
  })
}

export function sendInputs(b) {
  const last = groups.origin(b, {})
  const hint = b.fx.length ? 'After ' + last.name : ''
  const taps = sendPorts(b)
  if (b.fx.length && taps.length) taps[0].hint = 'Before FX'
  return [{ input: {}, name: 'Part out', hint }, ...taps]
}

export function selectPort(m, band) {
  if (!separated(m)) return
  const { view, layout, redraw } = editor
  if (band) view.bandPorts.add(m.id)
  else view.bandPorts.delete(m.id)
  followBand(m, band)
  if (view.focus === m.id) {
    if (layout === 'Desk' && !view.together) redraw.context()
    selected()
  }
  refresh()
}

export function openPort(m, band = false) {
  if (separated(m) && (m.kind !== 'table' || !hasBand(m))) selectPort(m, band)
  if (hasPeakBand(m.kind) && (band || separated(m))) return openField(m.id, 'peakRatio')
  if (m.kind === 'table' && (band || separated(m)) && hasBand(m)) {
    return openField(m.id, band ? 'groupClock' : 'clock')
  }
  return open(m.id)
}

export function openHarmonics(m) {
  const { pad } = part(m.id)
  if (pad && editor.session.pad !== pad) selectPad(pad)
  const { v } = harmonicSelection(m)
  const group = val(m, 'cycles').group
  if (group) revealBand(v, group)
  if (v.mode === 'Wave') v.mode = 'Level'
  openDrawing(m)
}
