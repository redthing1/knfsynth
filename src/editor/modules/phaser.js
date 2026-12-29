import { math } from '../../host/wasm/module.js'
import { fields } from '../../knf/patch/catalog.js'
import { resetGesture } from '../fabric/input.js'
import { ms } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { editor, param, signal } from '../workspace/context.js'
import { dragAxis, plotField } from '../workspace/controls.js'
import { activePlot, live } from '../workspace/live.js'
import { frequencyGrid, probe, responseLine } from './filter/curve.js'

export function phaserPoints(model, rate) {
  const points = [{ cutoff: model.cut }]
  for (const cutoff of math.phaserGrid(model, rate)) points.push({ cutoff })
  return points
}

// The mixed signal dips below unity. Above that line, the wet signal's
// delay remains visible even when none of the dry signal is mixed in.
const height = (level) => 0.39 - 0.32 * Math.log10(Math.max(0.02, level))

export function phaser(m) {
  const plot = canvas('Centre ↔ · Focus ↕', 'phaser-curve')
  const centre = param(m, 'cut')
  const line = plot.trace()
  const late = plot.trace('phase-delay')
  const marker = plot.trace('base-line')
  const inspect = probe(plot, null, height)
  const model = {}
  let rate
  function paint(info) {
    const hz = editor.audio?.sampleRate || 48000
    let changed = rate !== hz
    for (const key of fields.phaser) {
      const value = signal(m, key, info?.controls)
      if (model[key] !== value) changed = true
      model[key] = value
    }
    if (!changed) return
    rate = hz
    const grid = frequencyGrid(centre, phaserPoints(model, rate), rate, 240)
    const { curve, delay } = math.phaserCurve(model, grid.hz, rate)
    const peak = Math.max(...delay)
    const scale = 34 / peak
    let path = 'M0 39'
    for (const [i, x] of grid.x.entries())
      path += 'L' + (x * 360).toFixed(2) + ' ' + (39 - scale * delay[i]).toFixed(2)
    late(path + 'V39Z')
    marker('M' + 360 * centre.fraction(model.cut) + ' 0V100')
    line(responseLine(grid, curve, height))
    plot.text('Delay ' + ms(peak))
    inspect(grid, curve, delay)
  }
  live(plot, () => paint())
  activePlot(plot, m, paint)
  plotField(plot, m, (q) => (q.y < 0.39 ? 'q' : 'cut'))
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return dragAxis(plot, m, 'Phaser', 'cut', 'q')
}
