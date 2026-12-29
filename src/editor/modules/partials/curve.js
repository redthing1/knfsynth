import { math } from '../../../host/wasm/module.js'
import { $$ } from '../../fabric/elements.js'
import { fmt } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { val, editor } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { activePlot, live } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { fieldIndex, frameAt, selectFrame, insertFrame } from '../field.js'
import { measure } from './playback.js'

// sample each interval separately. two close frames can contain an entire dip
// and opposite phases can cancel even when their levels are identical.
function trace(points, partial, phase, y) {
  const pair = new Float64Array(2)
  let path = ''
  let last
  function sample(t) {
    math.spectrum(points, t, pair, partial)
    const amplitude = Math.hypot(pair[0], pair[1])
    const value = phase
      ? (Math.atan2(pair[1], pair[0]) * 180) / Math.PI
      : 20 * Math.log10(amplitude)
    if (phase && amplitude < 1e-9) {
      last = undefined
      return
    }
    const wrap = phase && Math.abs(last - value) > 180
    path +=
      (last === undefined || wrap ? 'M' : 'L') +
      (t * 360).toFixed(2) +
      ' ' +
      (100 * y(value)).toFixed(2)
    last = value
  }

  // include the point of closest approach to zero. even a dense grid
  // can miss a brief cancellation between unequal levels.
  const end = new Float64Array(2)
  let start = 0
  sample(start)
  for (const { at } of points) {
    if (at === start) continue
    math.spectrum(points, at, end, partial)
    const dx = end[0] - pair[0]
    const dy = end[1] - pair[1]
    const distance = dx * dx + dy * dy
    const low = distance ? -(pair[0] * dx + pair[1] * dy) / distance : 0
    const steps = Math.max(10, Math.ceil((at - start) * 300))
    for (let j = 1; j <= steps; j++) {
      if (j - 1 < low * steps && low * steps < j) sample(start + (at - start) * low)
      if (j < steps) sample(start + ((at - start) * j) / steps)
    }
    sample(at)
    start = at
  }
  if (start < 1) sample(1)
  return path
}

function partialCurve(m, field, index, scale) {
  const phase = field === 'Phase'
  const plot = canvas(
    field + ' · Double-click to add a frame',
    'partial-curve ' + (phase ? 'bipolar' : 'magnitude')
  )
  const data = () => val(m, 'partials')
  const y = (value) => 0.94 - 0.88 * scale.position(value)
  const draw = plot.trace()
  const knots = data().points.map(() => plot.handle('', 'node'))
  const dots = $$('.node', plot)
  const selectedAt = plot.handle('Selected', 'knot-line')
  const locate = plot.handle('Playing', 'locator')
  locate(-1, 0)
  const shifted = plot.handle('Group', 'locator group-time')
  shifted(-1, 0)
  activePlot(plot, m, (info) => {
    const t = info?.cursor?.[m.id] ?? -1
    const i = index(m)
    const { times, weights } = t >= 0 && data().group[i] ? measure(m, info, t) : {}
    locate(times && weights[i] === 1 ? -1 : t, 0)
    shifted(times && weights[i] ? times[i] : -1, 0)
  })

  // controls outside this source also cause a repaint. keep the drawing only
  // while the selected partial's frame times, levels and phases agree.
  let previous
  live(plot, () => {
    const { points, group } = data()
    const i = index(m)
    plot.classList.toggle('in-group', !!group[i])
    const selected = fieldIndex(m)
    selectedAt(points[selected].at, 0)
    dots.forEach((n, j) => n.classList.toggle('chosen', j === selected))
    const shape = points.flatMap((f) => [f.at, f.levels[i], f.phases[i]])
    if (previous && shape.every((x, j) => x === previous[j])) return
    previous = shape
    draw(trace(points, i, phase, y))
    points.forEach((f, j) => {
      const value = phase ? f.phases[i] * 360 : 20 * Math.log10(f.levels[i])
      knots[j](f.at, y(value))
    })
  })

  drag(
    plot,
    'Partial ' + field,
    (q) => {
      const frame = frameAt(m, q.x)
      selectFrame(m, frame)
      const i = index(m, true)
      return { frame, i, start: scale.position(scale.get(m, i)) }
    },
    (q, a) => {
      if (Math.abs(q.dy * q.h) < 1 && !a.moved) return
      a.moved = true
      const h = clamp(a.start - q.travel('y').dy / 0.88)
      const value = scale.value(h)
      if (value === scale.get(m, a.i)) return
      editor.session.reshape(m, (x) => scale.set(x, x.points[a.frame], a.i, value))
      read(
        'Partial ' + (a.i + 1) + ' · ' + field,
        value <= -96 && !phase ? 'Off' : fmt(value, 2) + ' ' + scale.unit
      )
    }
  )
  plot.ondblclick = (e) => {
    const r = plot.getBoundingClientRect()
    insertFrame(m, clamp((e.clientX - r.left) / r.width))
  }
  return plot
}

export { partialCurve }
