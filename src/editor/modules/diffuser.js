import { math } from '../../host/wasm/module.js'
import { canvas } from '../fabric/plot.js'
import { ms } from '../fabric/parameter.js'
import { resetGesture } from '../fabric/input.js'
import { editor, param, signal } from '../workspace/context.js'
import { dragAxis, plotField } from '../workspace/controls.js'
import { activePlot, live } from '../workspace/live.js'

export function diffuser(m) {
  const plot = canvas('Length ↔ · Density ↕', 'bipolar reflections')
  const length = param(m, 'time')
  const left = plot.trace('burst')
  const right = plot.trace('burst motion-line')
  const marker = plot.trace('base-line')
  const model = {}
  let rate
  function draw(info) {
    const hz = editor.audio?.sampleRate || 48000
    let changed = hz !== rate
    for (const key of ['time', 'density', 'balance']) {
      const value = signal(m, key, info?.controls)
      if (model[key] !== value) changed = true
      model[key] = value
    }
    if (!changed) return
    rate = hz
    // Give even a 3 ms cluster room to show its individual arrivals.
    const width = 66 + 280 * length.fraction(model.time)
    const bins = Math.round(width / 3)
    const power = math.diffusion(model, bins, rate)
    const peak = Math.max(...power)
    let l = '',
      r = ''
    for (let i = 0; i < bins; ++i) {
      const start = 'M' + (5 + (width * i) / (bins - 1)).toFixed(2) + ' 50v'
      l += start + (-46 * Math.sqrt(power[i] / peak)).toFixed(2)
      r += start + (46 * Math.sqrt(power[bins + i] / peak)).toFixed(2)
    }
    left(l)
    right(r)
    marker('M' + (width + 9) + ' 0V100')
    plot.text(ms(model.time))
  }
  live(plot, () => draw())
  activePlot(plot, m, draw)
  plotField(plot, m, (q) => (q.y < 0.5 ? 'density' : 'time'))
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return dragAxis(plot, m, 'Diffuser', 'time', 'density')
}
