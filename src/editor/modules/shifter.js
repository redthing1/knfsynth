import { math } from '../../host/wasm/module.js'
import { span } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { param, signal } from '../workspace/context.js'
import { dragAxis } from '../workspace/controls.js'
import { live, activePlot } from '../workspace/live.js'

export function shifter(m) {
  const plot = canvas('Shift ↔ · Spread ↕', 'offsets')
  const scale = param(m, 'shift')
  const x = (hz) => (4 + 352 * scale.fraction(hz)).toFixed(2)
  const ticks = [-100, -10, -1, 1, 10, 100]
  plot.trace('gate-line')('M180 3V97' + ticks.map((v) => 'M' + x(v) + ' 47v6').join(''))
  const channels = ['left', 'right'].map((side, i) => {
    const reading = span('ear ' + side)
    plot.append(reading)
    const line = plot.trace('sweep ' + side)
    const head = plot.trace('taps ' + side)
    const y = i ? 75 : 25
    return (hz) => {
      const value = (i ? 'R  ' : 'L  ') + (hz > 0 ? '+' : '') + scale.format(hz)
      if (reading.textContent !== value) reading.textContent = value
      line('M180 ' + y + 'H' + x(hz))
      head('M' + x(hz) + ' ' + (y - 9) + 'v18')
    }
  })
  function draw(info) {
    const offsets = math.shifts({
      shift: signal(m, 'shift', info?.controls),
      spread: signal(m, 'spread', info?.controls)
    })
    channels.forEach((show, i) => show(offsets[i]))
  }
  live(plot, () => draw(null))
  activePlot(plot, m, draw)
  return dragAxis(plot, m, 'Frequency shift', 'shift', 'spread')
}
