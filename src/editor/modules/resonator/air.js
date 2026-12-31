import { limits } from '../../../knf/patch/catalog.js'
import { div, row, span } from '../../fabric/elements.js'
import { freq } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { groupOf, toggleRange } from '../../model/tone_group.js'
import { val } from '../../workspace/context.js'
import { activePlot, live } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { airPlot } from '../air.js'
import { drawBars } from '../drawing.js'
import { toneGroup } from '../tone_group.js'
import { ringBars } from './bars.js'
import { measure } from './tuning.js'
import { modePicker, ringSide } from './selection.js'

export function air(m) {
  const bars = canvas('Paint rings · M to listen', 'touch-bars air-bars')
  const picker = modePicker(m, bars)
  const { bodies, partner, taps } = ringSide(m, bars, picker, 'Air')
  const group = toneGroup(m, 'Choose rings for Air', () => picker.view.i)
  const detail = span('touch-detail')
  const levels = ringBars(bars, picker)
  let rings
  const infoFor = (i) =>
    freq(rings[i].frequency) + (groupOf(val(m, 'modes'))[i] ? ' · Air' : ' · Pure')

  function paint(info) {
    const b = partner()
    const { model, rows, other } = measure(m, info, b)
    rings = b ? other : rows
    const energy = info?.ringing?.[m.id]
    levels(
      rings,
      b ? energy?.slice(limits.modes) : energy,
      (r) => Math.max(0.055, Math.sqrt(r.level)),
      null,
      groupOf(model.modes)
    )
    const text = infoFor(picker.view.i)
    if (detail.textContent !== text) detail.textContent = text
  }
  live(bars, () => paint(null))
  activePlot(bars, m, paint)
  drawBars(m, bars, {
    label: 'Select rings for Air',
    count: limits.modes,
    select: picker.choose,
    inspect: (i) => read('#' + (i + 1), infoFor(i)),
    brush: (i) => toggleRange(val(m, 'modes'), i)
  })
  const tools = row(
    'mode-controls touch-tools',
    group,
    bodies,
    span('touch-caption', 'Rings'),
    picker.index,
    detail,
    ...taps
  )
  const panel = row('module-content', div('display', row('touch-plots', airPlot(m), bars), tools))
  panel.partner = partner
  return panel
}
