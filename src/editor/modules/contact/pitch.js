import { contactPoint } from '../../../knf/patch/catalog.js'
import { freq, ms } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { notes } from '../../model/notes.js'
import { clamp } from '../../model/patch.js'
import { editor } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { live, refresh } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { current, index, measure, name } from './state.js'

const fit = (key, n) => {
  const { min, max } = contactPoint[key]
  return clamp(+n.toFixed(2), min, max)
}

// adapt to a short bend on a long tail. both handles keep their scales
// for the entire gesture, including a turn through a flat pitch.
function frame(p) {
  const from = p.samples[2]
  const to = p.samples.at(-1)
  const bottom = Math.max(12, Math.min(from, to) - p.width * 0.5)
  const top = Math.max(from, to) + p.width * 0.5
  const centre = Math.sqrt(top * bottom)
  const octaves = Math.max(2, Math.log2(top / bottom) + 1.2)
  const duration = Math.max(p.sweep * 1.2, Math.min(p.decay, 2 * p.sweep))
  const y = (hz) => 0.5 - Math.log2(Math.max(1, hz) / centre) / octaves
  const x = (t) => 0.055 + (t / duration) * 0.89
  return { x, y, octaves, duration }
}

export function pitchGraph(m) {
  const plot = canvas(
    'Start bend · End pitch and glide',
    'contact-pitch'
  )
  const band = plot.trace('contact-width')
  const line = plot.trace()
  const start = plot.handle(),
    finish = plot.handle()
  let held
  live(plot, () => {
    const point = current(m)
    const p = measure(m, point)
    const { x, y } = held || frame(p)
    const path = (offset) => {
      const result = []
      for (let i = 0; i <= p.steps; i++) {
        const height = y(p.samples[3 * i + 2] + offset)
        result.push((360 * x((i * p.sweep) / p.steps)).toFixed(2) + ' ' + (height * 100).toFixed(2))
      }
      return result
    }
    band(
      p.width
        ? 'M' +
            path(0.5 * p.width).join('L') +
            'L' +
            path(-0.5 * p.width)
              .reverse()
              .join('L') +
            'Z'
        : ''
    )
    line('M' + path(0).join('L'))
    start(x(0), y(p.samples[2]))
    finish(x(p.sweep), y(point.hz))
    const startPitch = point.bend ? freq(p.samples[2]) + ' → ' : ''
    plot.text(startPitch + freq(point.hz) + ' · ' + notes.format(point.hz))
  })

  drag(
    plot,
    'Bend contact',
    (q) => {
      const origin = { ...current(m) }
      const shape = measure(m, origin)
      held = frame(shape)
      const landing = q.x > (held.x(0) + held.x(shape.sweep)) * 0.5
      return { origin, landing, frame: held }
    },
    (q, move) => {
      if (!move.moved && Math.hypot(q.dx * q.w, q.dy * q.h) < 2) return
      move.moved = true
      const { origin, landing, frame } = move
      const { dx, dy } = q.travel(landing ? undefined : 'y')
      const octaves = -dy * frame.octaves
      const point = landing
        ? {
            hz: fit('hz', origin.hz * 2 ** octaves),
            sweep: fit('sweep', origin.sweep + (dx * frame.duration) / 0.89)
          }
        : { bend: fit('bend', origin.bend + 12 * octaves) }
      editor.session.reshape(m, (points) => Object.assign(points[index(m)], point))
      read(name(m), landing ? freq(point.hz) + ' · ' + ms(point.sweep) : point.bend + ' st')
    },
    () => {
      held = null
      read()
      refresh()
    }
  )
  return plot
}
