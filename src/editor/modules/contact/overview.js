import { math } from '../../../host/wasm/module.js'
import { div, row, short, gap } from '../../fabric/elements.js'
import { ms } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { pair } from '../../workspace/controls.js'
import { openDrawing } from '../../workspace/navigation.js'
import { activePlot, live } from '../../workspace/live.js'
import { select, points, performance, name } from './state.js'

const height = (hz) => clamp(Math.log2(20000 / Math.max(20, hz)) / 10, 0.045, 0.955)
const xy = (x, y) => (x * 360).toFixed(2) + ' ' + (y * 100).toFixed(2)

function strokes(m) {
  const g = canvas('Pitch over time · select a contact to edit it', 'contact-summary')
  const paths = points(m).map(() => ({
    edge: g.trace('contact-width'),
    middle: g.trace('contact-line'),
    dot: g.handle()
  }))
  const traces = paths.map(({ edge, middle, dot }) => [edge.element, middle.element, dot.element])
  let hits = [],
    last,
    span,
    hover
  function mark() {
    traces.forEach((nodes, i) => nodes.forEach((n) => n.classList.toggle('chosen', i === hover)))
    g.text(hover == null ? ms(span) : name(m, hover) + ' · ' + ms(hits[hover].at))
  }
  function draw(info) {
    const controls = performance(m, info)
    const key = JSON.stringify(controls)
    if (info && key === last) return
    last = key
    const { model, pitch, duration, rate } = controls
    const shapes = points(m).map((p) => math.contact(model, p, pitch, duration, rate))
    span = Math.max(...shapes.map((p) => p.at + p.rise + p.decay))
    hits = []
    shapes.forEach((p, i) => {
      const { level, width, steps, samples, at, rise, decay, sweep } = p
      const mid = [],
        up = [],
        down = [],
        trajectory = [{ x: at / span, y: height(samples[2]) }]
      for (let j = 0; j <= steps; j++) {
        const t = j / steps
        const x = (at + rise + t * decay) / span
        const pitch = Math.min(steps, ((t * decay) / sweep) * steps)
        const k = Math.min(steps - 1, Math.floor(pitch))
        const hz = samples[k * 3 + 2] + (samples[k * 3 + 5] - samples[k * 3 + 2]) * (pitch - k)
        const y = height(hz)
        const half =
          Math.sqrt(samples[j * 3 + 1] * Math.abs(level)) *
          (0.065 + Math.min(0.26, (0.25 * width) / hz))
        if (!j) {
          const start = xy(at / span, y)
          up.push(start)
          down.push(start)
          mid.push(start)
        }
        up.push(xy(x, y - half))
        down.push(xy(x, y + half))
        mid.push(xy(x, y))
        trajectory.push({ x, y })
      }
      const { edge, middle, dot } = paths[i]
      for (const el of traces[i]) el.classList.toggle('noise', !!width)
      dot((at + rise) / span, height(samples[2]))
      edge('M' + up.join('L') + 'L' + down.reverse().join('L') + 'Z')
      middle(level ? 'M' + mid.join('L') : '')
      hits.push({ trajectory, at })
    })
    mark()
  }

  function pick(e) {
    const rect = g.getBoundingClientRect()
    let best = Infinity,
      nearest = 0
    hits.forEach(({ trajectory }, i) => {
      for (const { x, y } of trajectory) {
        const distance = Math.hypot(
          e.clientX - rect.x - x * rect.width,
          e.clientY - rect.y - y * rect.height
        )
        if (distance < best) {
          best = distance
          nearest = i
        }
      }
    })
    return nearest
  }
  g.addEventListener('pointermove', (e) => {
    const i = pick(e)
    if (i !== hover) {
      hover = i
      mark()
    }
  })
  g.addEventListener('pointerleave', () => {
    hover = null
    mark()
  })
  g.addEventListener('click', (e) => {
    select(m, pick(e))
    openDrawing(m)
  })
  activePlot(g, m, draw)
  return live(g, () => draw())
}

export function contactBody(m, big) {
  const n = points(m).length
  const button = short('Edit contacts', n === 1 ? 'Edit contact' : 'Edit ' + n + ' contacts', () =>
    openDrawing(m)
  )
  const bar = row('contact-link', button, big && gap(), big && pair(m, 'seed'))
  return row('module-content', div('display', strokes(m), bar))
}
