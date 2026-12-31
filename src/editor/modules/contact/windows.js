import { math } from '../../../host/wasm/module.js'
import { hitSteps } from '../../../knf/patch/catalog.js'
import { plotPoint } from '../../fabric/plot.js'
import { contact } from '../../model/contact.js'
import { grainOutline } from '../grain.js'
import { grainLights } from './state.js'

export const windowControls = ['size', 'skew', ...hitSteps]

// Count hits in the engine's clock. The expanded ruler works in the
// drawing's own milliseconds so dragging a hit always edits its Start.
export function grainSequence(hits, player, rate, clock = 1) {
  const active = contact.played(hits, player, rate / 1000)
  const size = player.size / clock
  const peak = math.grainPeak(player.size, player.skew)
  const maximum = Math.max(1, ...hits.map((p) => Math.abs(p.level)))
  const rows = hits.map((p, i) => ({
    start: p.at / clock,
    height: Math.sqrt(Math.abs(p.level) / maximum),
    active: active.has(i)
  }))
  const length = Math.max(...rows.map((p) => p.start)) + size
  return { size, peak, length, rows }
}

export function windowPath({ size, peak, rows }, i, x) {
  const { start, height, active } = rows[i]
  const y = (gain) => 0.92 - 0.82 * height * gain
  let path = ''
  grainOutline(peak, (t, gain, first) => {
    path += plotPoint(x(start + size * t), y(gain), first)
  })
  const at = x(start)
  return {
    active,
    start: at,
    top: y(1),
    outline: path + 'Z',
    mark: plotPoint(at, y(0), true) + plotPoint(at, y(1), false)
  }
}

export function grainTraces(plot, take) {
  plot.classList.add('contact-rhythm')
  const windows = plot.trace('contact-windows')
  const marks = plot.trace('contact-times')
  const skipped = plot.trace('skipped-hits')
  const light = grainLights(plot, take)
  let grains = []
  return {
    draw(sequence, x) {
      grains = sequence.rows.map((_, i) => windowPath(sequence, i, x))
      const heard = grains.filter((g) => g.active)
      windows(heard.map((g) => g.outline).join(''))
      marks(heard.map((g) => g.mark).join(''))
      skipped(
        grains
          .filter((g) => !g.active)
          .map((g) => g.mark)
          .join('')
      )
      return grains
    },
    light: (info) => light(info, grains)
  }
}
