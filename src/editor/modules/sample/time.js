import { math } from '../../../host/wasm/module.js'
import { defs } from '../../../knf/patch/catalog.js'
import { span as label } from '../../fabric/elements.js'
import { ms } from '../../fabric/parameter.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { editor, val } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { activePlot, live, plotChanges } from '../../workspace/live.js'
import { grainOutline } from '../grain.js'

// leave room for the next launch even for clouds with gaps.
export function grainTime({ size, gate, skew, density }, fixed) {
  const peak = gate ? math.grainPeak(size, skew) : 0.5
  const interval = gate ? 0 : size / density
  const span = fixed ?? 2 ** Math.ceil(Math.log2(Math.max(size, interval) * 1.18))
  const x = (t) => 0.035 + (0.93 * t) / span
  return { size, peak, interval, span, x }
}

function timeHandle(plot, name, caption) {
  const handle = plot.handle(name)
  const tag = label('grain-label')
  plot.append(tag)
  return (x, y, t) => {
    handle(x, y)
    tag.style.left = x * 100 + '%'
    tag.style.top = y * 100 + '%'
    tag.classList.toggle('before', x > 0.65)
    tag.hidden = x > 1
    tag.textContent = caption + ' ' + ms(t)
  }
}

function windowPath(start, size, view) {
  let path = ''
  grainOutline(view.peak, (t, level, first) => {
    path += plotPoint(view.x(start + t * size), 0.86 - 0.72 * level, first)
  })
  return path
}

export function grainTimePlot(m) {
  const cloud = !val(m, 'gate')
  const other = cloud ? 'density' : 'skew'
  const hint = cloud ? 'Next launch ↔ · Density' : 'Peak ↔'
  const plot = canvas(hint + ' · End ↔ · Size', 'grain-time')
  const neighbours = plot.trace('grain-neighbours')
  const shade = plot.trace('shade')
  const line = plot.trace()
  const ticks = plot.trace('grain-ticks')
  const end = timeHandle(plot, 'Size', 'Size')
  const second = timeHandle(plot, cloud ? 'Density' : 'Peak', cloud ? 'Every' : 'Peak')
  const lights = plot.trace('grain-lights')
  let held, view

  const draw = plotChanges(m, ['size', 'gate', 'skew', 'density'], (model, _, fixed) => {
    const { size } = model
    view = grainTime(model, fixed)
    const { x, peak, interval, span } = view
    const main = windowPath(0, size, view)
    const at = cloud ? interval : size * peak
    let echoes = ''
    if (interval) {
      for (let i = 1; i <= 2 * defs.take.density.max && i * interval < span; i++)
        echoes += windowPath(i * interval, size, view)
    }
    neighbours(echoes)
    shade(main + 'Z')
    line(main)
    ticks('M' + 360 * x(at) + ' 14V86M' + 360 * x(size) + ' 60V86')
    end(x(size), 0.86, size)
    second(x(at), 0.14, at)
  })
  live(plot, () => draw(null, held))
  activePlot(plot, m, (info) => {
    draw(info, held)
    const reading = info?.grains?.[m.id]
    let points = ''
    if (reading)
      for (let i = 1; i < reading.length; i += 2) {
        // the meter reports the shaped phase on either side of the peak.
        const p = reading[i]
        const t = p < 0.5 ? 2 * p * view.peak : 1 - 2 * (1 - p) * (1 - view.peak)
        const y = 0.86 - 0.72 * Math.sin(Math.PI * p) ** 2
        points += plotPoint(view.x(t * view.size), y, true) + 'v3'
      }
    lights(points)
  })

  const field = (q) => (q.y < 0.5 ? other : 'size')
  plotField(plot, m, field)
  drag(
    plot,
    'Grain window',
    (q) => {
      const size = val(m, 'size')
      const key = field(q)
      held = view.span
      return { size, key, initial: val(m, key) }
    },
    (q, { size, key, initial }) => {
      const shift = (q.travel('x').dx * held) / 0.93
      if (!shift && !q.dx && q.ev.type === 'pointerdown') return
      const value =
        key === 'size'
          ? initial + shift
          : key === 'skew'
            ? initial + (100 * shift) / size
            : size / Math.max(size / defs.take.density.max, size / initial + shift)
      editor.session.update(m, key, value)
    },
    () => {
      held = undefined
      draw(null, held)
    }
  )
  return plot
}
