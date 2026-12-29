import { math } from '../../host/wasm/module.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { dragAxis, plotField } from '../workspace/controls.js'
import { live, motion, plotChanges } from '../workspace/live.js'

function excursion(g) {
  const band = g.trace('shade')
  const heard = g.trace('played')
  const x = (value) => clamp(0.5 + value * 0.5)
  let left, right
  function show(range) {
    const a = range ? x(range.low) : 0
    const b = range ? x(range.high) : 0
    if (left === a && right === b) return
    left = a
    right = b
    band(a < b ? 'M' + a * 360 + ' 0H' + b * 360 + 'V100H' + a * 360 + 'Z' : '')
    heard.element.style.clipPath = 'inset(0 ' + (100 - b * 100) + '% 0 ' + a * 100 + '%)'
  }
  show(null)
  return { heard, show }
}

export function transfer(m) {
  const g = canvas('Input ↔ · Mix ↕', 'bipolar transfer')
  const dry = g.trace('gate-line')
  const line = g.trace()
  const played = excursion(g)
  const draw = plotChanges(m, ['drive', 'mix', 'type', 'trim'], (model) => {
    const samples = math.drive(model)
    let peak = 1
    for (const value of samples) peak = Math.max(peak, Math.abs(value))
    const scale = 0.45 / peak
    dry('M0 ' + (50 + 100 * scale) + 'L360 ' + (50 - 100 * scale))
    let path = ''
    for (let i = 0; i < samples.length; ++i) {
      path += plotPoint(i / (samples.length - 1), 0.5 - scale * samples[i])
    }
    line(path)
    played.heard(path)
  })
  live(g, () => draw())
  motion(g, (info) => {
    draw(info)
    played.show(info.excursion?.[m.id])
  })

  plotField(g, m, () => 'drive')
  return dragAxis(g, m, 'Drive and mix', 'drive', 'mix')
}
