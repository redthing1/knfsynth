import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { row, span } from '../fabric/elements.js'
import { fmt } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { notes } from '../model/notes.js'
import { part, soundingPitch, waveSettings } from '../workspace/context.js'
import { dragAxis, number, plotField } from '../workspace/controls.js'
import { live, activePlot } from '../workspace/live.js'
import { namedStops } from '../workspace/stops.js'
import { drawSource } from './waveform.js'

const icons = ['sine', 'square', 'pulse']
const shapes = defs.osc.subWave.labels.map((name, i) => ({ name, text: '', icon: icons[i] }))

export function divide(m) {
  const owner = part(m.id)
  const plot = canvas('Sub wave ↔ · M to listen', 'waveform divide')
  const guides = plot.trace('gate-line')
  drawSource(plot, m, { divide: true })
  plotField(plot, m, () => 'subWave')
  dragAxis(plot, m, 'Sub wave', 'subWave', 'subWave')

  const note = span('division-note')
  let previous = 0
  function update(info) {
    const tone = waveSettings(m, info)
    const n = tone.subTurns
    const hz = math.tuned(tone, math.hz(soundingPitch(owner, info))) / n
    const name = notes.format(hz)
    if (name !== note.textContent) note.textContent = name
    const value = fmt(hz) + ' Hz'
    if (note.title !== value) note.title = value
    if (n === previous) return
    previous = n
    let grid = ''
    for (let i = 1; i < n; i++) grid += 'M' + (360 * i) / n + ' 0V100'
    guides(grid)
  }
  live(note, () => update())
  activePlot(note, m, update)

  const choices = namedStops(m, 'subWave', shapes, (value) => {
    plot.preview = value == null ? null : { subWave: value }
    plot.reactive()
  })
  return [plot, row('division-pitch', number(m, 'subTurns', { arrows: true }), note), choices]
}
