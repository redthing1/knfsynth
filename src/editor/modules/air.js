import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { canvas, curve, plotPoint } from '../fabric/plot.js'
import { val } from '../workspace/context.js'
import { dragAxis, plotField } from '../workspace/controls.js'
import { live, activePlot, plotChanges } from '../workspace/live.js'

const scale = 0.32 / defs.bank.airWidth.max
const height = (power) => 0.87 - 0.74 * power

// a bank can show 128 copies of the same profile on every meter tick.
let profile
export function airBand(centre, width, bottom, height) {
  const steps = 18
  profile ??= Array.from({ length: steps + 1 }, (_, i) =>
    math.partialAir(100, (3 * i) / steps - 1.5)
  )
  const radius = 1.5 * width
  return (
    curve(
      steps,
      (_, t) => bottom - height * profile[Math.round(t * steps)],
      centre - radius,
      centre + radius
    ) + 'Z'
  )
}

// the line is the energy left in the tone. the handles straddle
// the noise profile at half its peak power.
export function airPlot(m) {
  const bank = m.kind === 'bank'
  const plot = canvas(
    'Up for Air · Out for Width' + (bank ? ' · M to hear the group' : ''),
    'air-profile'
  )
  plot.dataset.listen = m.id
  if (bank) plot.dataset.band = 'band'
  const base = plot.trace('base-line')
  const shade = plot.trace('shade')
  const band = plot.trace()
  const tone = plot.trace('air-tone')
  const left = plot.handle('Width', 'node edge')
  const right = plot.handle('Width', 'node edge')
  const peak = plot.handle('Air')

  function shape(mix, width) {
    const spread = width * scale * 3
    return curve(
      64,
      (_, t) => height(math.partialAir(mix, 3 * t - 1.5)),
      0.5 - spread,
      0.5 + spread
    )
  }
  const paint = plotChanges(m, ['air', 'airWidth'], ({ air, airWidth }) => {
    const resting = air === val(m, 'air') && airWidth === val(m, 'airWidth')
    base(resting ? '' : shape(val(m, 'air'), val(m, 'airWidth')))
    const path = shape(air, airWidth)
    const line = height(1 - math.partialAir(air, 0))
    tone(plotPoint(0.5, height(0), true) + plotPoint(0.5, line))
    band(path)
    shade(path + 'Z')
  })
  activePlot(plot, m, paint)
  live(plot, () => {
    const spread = val(m, 'airWidth') * scale
    const power = math.partialAir(val(m, 'air'), 0)
    left(0.5 - spread, height(0.5 * power))
    right(0.5 + spread, height(0.5 * power))
    peak(0.5, height(power))
    paint()
  })

  plotField(plot, m, ({ x, w }) => (Math.abs(x - 0.5) * w < 9 ? 'air' : 'airWidth'))
  dragAxis(plot, m, 'Shape air', 'airWidth', 'air', (key, control, start) => {
    const origin = control.value
    if (key === 'airWidth') {
      const sign = start.x < 0.5 ? -1 : 1
      return (q) => control.set(origin + (sign * q.travel('x').dx) / scale)
    }
    return (q) => control.set(origin - (100 * q.travel('y').dy) / 0.74)
  })
  return plot
}
