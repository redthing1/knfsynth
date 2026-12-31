import { defs, limits, strikeMaps } from '../../../knf/patch/catalog.js'
import { cmd, div, mark, row, span } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { freq, ms } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { notes } from '../../model/notes.js'
import { axes } from '../../model/resonator.js'
import { pairedBody } from '../../workspace/context.js'
import { choice } from '../../workspace/controls.js'
import { activePlot, live } from '../../workspace/live.js'
import { inspectSettings } from '../../workspace/model_comparison.js'
import { measure } from './modes.js'
import { modePicker, ringSide } from './selection.js'
import { modeBars } from './bars.js'
import { strikePosition } from './strike_position.js'

const level = (gain) => {
  if (gain <= 1e-5) return '−∞ dB'
  const db = Math.round(20 * Math.log10(gain))
  return (db < 0 ? '−' + -db : db) + ' dB'
}

export function strike(m) {
  const plot = canvas(
    'Strike ↔ · Drag the top grips for width · Shift for fine movement',
    'touch-map strike-map'
  )
  const bars = canvas('Strike level · Choose a mode · M to listen', 'touch-bars strike-bars')
  const plots = row('touch-plots', plot, bars)
  const picker = modePicker(m, bars)
  const detail = span('touch-detail')
  const label = span('touch-caption')
  const position = strikePosition(m, plot, picker)
  const { bodies, partner, taps } = ringSide(m, bars, picker, 'Strike profile')
  let feed = 1
  let indirect
  const gain = (ring) => indirect || level(ring.level * feed)
  const levels = modeBars(bars, picker, gain)

  function paint(info, map) {
    const b = partner()
    const { model, rows, other } = measure(m, info, b, map)
    const geometry = b && model.partner ? model.partner - 1 : model.mode
    const rings = b ? other : rows
    const ring = rings[picker.view.i]
    const energy = info?.ringing?.[m.id]
    feed = b ? model.aim / 100 : 1 - model.aim / 100
    indirect = !feed && model.coupling ? (b ? 'via A' : 'via B') : ''
    const mapName = defs.body.strikeMap.options[model.strikeMap]
    const bank = mapName === strikeMaps.bars
    plots.classList.toggle('strike-bank', bank)
    position(model, rings, b, geometry, mapName)
    levels(
      rings,
      b ? energy?.slice(limits.modes) : energy,
      (r) => Math.sqrt(r.level * feed),
      (_, i) => Math.sqrt(model.modes.levels[i] * feed)
    )

    const name = defs.body.mode.options[geometry]
    const text = bank
      ? notes.format(ring.frequency) + ' · ' + ms(ring.duration)
      : freq(ring.frequency) + ' · ' + gain(ring)
    const hint =
      name +
      ' · ' +
      (indirect ? 'Coupled' : 'Direct strike') +
      ' · ' +
      text +
      (pairedBody(m) ? ' · Balance on Pair' : '')
    if (detail.textContent !== text) detail.textContent = text
    if (detail.title !== hint) mark(detail, hint)
    const axis = bank
      ? ''
      : mapName === strikeMaps.surface && geometry === 2
        ? 'Centre → Rim'
        : name
    if (label.textContent !== axis) label.textContent = axis
  }

  onContext(bars, (_, point) => {
    const { left, width } = bars.getBoundingClientRect()
    const i = point ? picker.at((point.x - left) / width) : picker.view.i
    const items = axes.map((axis) => cmd(axis, () => picker.edit(i, axis)))
    return openCommands(bars, 'Mode ' + (i + 1), items, point)
  })

  const map = choice(m, 'strikeMap', {
    group: true,
    inspect: inspectSettings(m, 'strikeMap', (value, patch, info) => {
      if (patch) paint(info, value)
      else if (value == null) paint(null)
    })
  })
  live(plot, () => paint(null))
  activePlot(plot, m, paint)
  const tools = row(
    'mode-controls touch-tools strike-tools',
    map,
    bodies,
    label,
    picker.index,
    detail,
    ...taps
  )
  const panel = row('module-content', div('display', plots, tools))
  panel.partner = partner
  return panel
}
