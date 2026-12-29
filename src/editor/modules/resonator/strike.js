import { defs, limits } from '../../../knf/patch/catalog.js'
import { div, mark, row, span } from '../../fabric/elements.js'
import { freq } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { incoming } from '../../model/patch.js'
import { editor, val } from '../../workspace/context.js'
import { choice, segments } from '../../workspace/controls.js'
import { tap, followRing } from '../../workspace/listening.js'
import { activePlot, live, refresh } from '../../workspace/live.js'
import { inspectSettings } from '../../workspace/model_comparison.js'
import { measure } from './modes.js'
import { modePicker } from './selection.js'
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
  const picker = modePicker(m, bars)
  const detail = span('touch-detail')
  const label = span('touch-caption')
  const position = strikePosition(m, plot, picker)
  const taps = [tap(m, 'mode'), tap(m, 'modeB')]
  const links = incoming(editor.session.p, m.id)
  const routed = links.some(({ key }) => key === 'aim' || key === 'coupling')
  const paired = () => routed || val(m, 'aim') || val(m, 'coupling') || val(m, 'pickup')
  const partner = () => !!(paired() && picker.view.partner)
  const bodies = segments('Strike profile · Body', ['A', 'B'], partner() ? 'B' : 'A', (_, side) => {
    picker.view.partner = !!side
    followRing(m, partner())
    refresh()
  })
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
    position(model, ring, b, geometry)
    levels(
      rings,
      b ? energy?.slice(limits.modes) : energy,
      (r) => Math.sqrt(r.level * feed),
      (_, i) => Math.sqrt(model.modes.levels[i] * feed)
    )

    const name = defs.body.mode.options[geometry]
    const text = freq(ring.frequency) + ' · ' + gain(ring)
    const hint =
      name +
      ' · ' +
      (indirect ? 'Coupled' : 'Direct strike') +
      ' · ' +
      text +
      (paired() ? ' · Balance on Pair' : '')
    if (detail.textContent !== text) detail.textContent = text
    if (detail.title !== hint) mark(detail, hint)
    const axis = model.strikeMap && geometry === 2 ? 'Centre → Rim' : name
    if (label.textContent !== axis) label.textContent = axis
  }

  const map = choice(m, 'strikeMap', {
    group: true,
    inspect: inspectSettings(m, 'strikeMap', (value, patch, info) => {
      if (patch) paint(info, value)
      else if (value == null) paint(null)
    })
  })
  live(plot, () => {
    const b = partner()
    bodies.hidden = !paired()
    bodies.parameter.set(Number(b), true)
    bars.dataset.band = b ? 'modeB' : 'mode'
    taps[0].hidden = b
    taps[1].hidden = !b
    paint(null)
  })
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
  const panel = row('module-content', div('display', row('touch-plots', plot, bars), tools))
  panel.partner = partner
  return panel
}
