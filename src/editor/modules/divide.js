import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { div, row, span } from '../fabric/elements.js'
import { fmt } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { notes } from '../model/notes.js'
import { part, soundingPitch, waveSettings } from '../workspace/context.js'
import { dragAxis, plotAxes, plotField } from '../workspace/controls.js'
import { tap } from '../workspace/listening.js'
import { live, activePlot } from '../workspace/live.js'
import { namedStops } from '../workspace/stops.js'
import { drawSource } from './waveform.js'

const turns = defs.osc.subTurns
const ratios = Array.from({ length: turns.max - turns.min + 1 }, (_, i) =>
  turns.format(turns.min + i)
)

export function divide(m) {
  const owner = part(m.id)
  const plot = canvas(
    'Sub wave ↔ · Divide ↕ · Dashed without Divide · M for the lower wave',
    'waveform divide'
  )
  plot.compare = { sub: 0 }
  const guides = plot.trace('gate-line')
  plot.dataset.listen = m.id
  plot.dataset.band = 'divided'
  drawSource(plot, m, { divide: true })
  dragAxis(plot, m, 'Divide', 'subWave', 'sub')
  plotField(plot, m, () => 'sub')

  const base = span('upper')
  const lower = span('lower')
  const reading = row('divide-pitch axis-reading', base, lower)
  const axes = plotAxes(m, 'subWave', 'sub', reading)
  let previous = 0
  function update(info) {
    const tone = { ...waveSettings(m, info), ...plot.preview }
    const n = tone.subTurns
    const hz = math.tuned(tone, math.hz(soundingPitch(owner, info)))
    const low = fmt(hz / n) + ' Hz · ' + notes.format(hz / n)
    const high = fmt(hz) + ' ÷ ' + n + ' ='
    if (high !== base.textContent) base.textContent = high
    if (low !== lower.textContent) lower.textContent = low
    if (n === previous) return
    previous = n
    let grid = ''
    for (let i = 1; i < n; i++) grid += 'M' + (360 * i) / n + ' 0V100'
    guides(grid)
  }
  live(reading, () => update())
  activePlot(reading, m, update)

  const compare = (key) => (value) => {
    plot.preview = value == null ? null : { [key]: value }
    plot.reactive()
    update()
  }
  const choices = row(
    'divide-shape',
    tap(m, 'divided'),
    namedStops(m, 'subTurns', ratios, compare('subTurns')),
    namedStops(m, 'subWave', defs.osc.subWave.labels, compare('subWave'))
  )
  return row('module-content', div('display', plot, axes, choices))
}
