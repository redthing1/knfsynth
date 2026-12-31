import { plotAxis } from '../../fabric/adjustment.js'
import { available } from '../../model/assignment.js'
import { editor, val } from '../../workspace/context.js'
import { contact } from '../../model/contact.js'
import { grainOutput } from '../grain_input.js'
import { rakeStrip } from './rake.js'
import { div, row, short, gap } from '../../fabric/elements.js'
import { ms } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { dragAxis, pair, plotField, choice } from '../../workspace/controls.js'
import { openDrawing } from '../../workspace/navigation.js'
import { activePlot, live } from '../../workspace/live.js'
import { select, points, performedContacts, name, index, listenContacts } from './state.js'

const height = (hz) => clamp(Math.log2(20000 / Math.max(20, hz)) / 10, 0.045, 0.955)
const xy = (x, y) => (x * 360).toFixed(2) + ' ' + (y * 100).toFixed(2)

function contactTrace(g, timed) {
  const edge = g.trace('contact-width')
  const middle = g.trace('contact-line')
  const start = g.trace('contact-start')
  const dot = g.handle()
  const elements = [edge.element, middle.element, start.element, dot.element]

  function draw(p, span) {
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
        const onset = xy(at / span, y)
        up.push(onset)
        down.push(onset)
        mid.push(onset)
      }
      up.push(xy(x, y - half))
      down.push(xy(x, y + half))
      mid.push(xy(x, y))
      trajectory.push({ x, y })
    }
    for (const el of elements) el.classList.toggle('noise', !!width)
    start(timed ? 'M' + xy(at / span, 0.035) + 'v14' : '')
    dot((at + rise) / span, height(samples[2]))
    edge('M' + up.join('L') + 'L' + down.reverse().join('L') + 'Z')
    middle(level ? 'M' + mid.join('L') : '')
    return { trajectory, at, tail: rise + decay }
  }
  function select(chosen) {
    for (const el of elements) el.classList.toggle('chosen', chosen)
  }
  return { draw, select }
}

function strokes(m) {
  const timed = available(editor.session, m, 'spacing')
  const across = timed ? 'spacing' : 'stretch'
  const g = canvas(
    'Drag for ' + (timed ? 'spacing' : 'stretch') + ' and pitch · Click to edit · M to hear one',
    'contact-summary'
  )
  const paths = points(m).map(() => contactTrace(g, timed))
  let hits = [],
    span,
    hover,
    dragging,
    moved
  function mark() {
    const target = g.hasAttribute('data-heard') ? index(m) : hover
    const chosen = hits[target]
    paths.forEach((path, i) => path.select(i === target))
    if (dragging === 'spacing') g.text(ms(Math.max(...hits.map((h) => h.at))) + ' · Last hit')
    else g.text(chosen ? name(m, target) + ' · ' + ms(chosen.at) : ms(span))
  }
  const draw = performedContacts(m, (shapes) => {
    span = Math.max(...shapes.map((p) => p.at + p.rise + p.decay))
    hits = shapes.map((p, i) => paths[i].draw(p, span))
    mark()
  })

  function nearest(u, v) {
    const w = g.clientWidth,
      h = g.clientHeight
    let best = Infinity,
      selected = 0
    hits.forEach(({ trajectory, at }, i) => {
      let distance = Math.abs(u - at / span) * w
      if (!timed || v >= 0.24) {
        distance = Infinity
        for (const { x, y } of trajectory)
          distance = Math.min(distance, Math.hypot((u - x) * w, (v - y) * h))
      }
      if (distance < best) {
        best = distance
        selected = i
      }
    })
    return selected
  }
  function pick(e) {
    const box = g.getBoundingClientRect()
    return nearest((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height)
  }

  listenContacts(g, m, m, nearest)
  plotField(g, m, ({ y }) => (y < 0.24 ? across : 'pitch'))
  g.addEventListener('pointerdown', () => (moved = false))
  dragAxis(
    g,
    m,
    'Shape ' + m.name,
    across,
    'pitch',
    (key, control, start) => {
      dragging = key
      hover = nearest(start.x, start.y)
      moved = true
      if (key === 'pitch') {
        const change = plotAxis(control, start.h, 6 * (control.max - control.min))
        return (p) => change(-p.dy, p.travel('y').fine)
      }
      if (key !== 'spacing') return
      const row = hits
      const anchor = row[nearest(start.x, start.y)].at || Math.max(...row.map((h) => h.at))
      const origin = anchor / span
      const base = control.value
      return (p) => {
        const x = clamp(origin + p.travel('x').dx)
        control.set(Math.min(control.max, base * contact.spacingAt(row, anchor, x)))
      }
    },
    () => {
      dragging = null
      mark()
    }
  )
  g.addEventListener('pointermove', (e) => {
    if (dragging) return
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
    if (e.detail && moved) return
    select(m, pick(e))
    openDrawing(m)
  })
  activePlot(g, m, draw)
  return live(g, () => draw())
}

export function contactBody(m, big) {
  const rake = val(m, 'clock') === 1
  const n = points(m).length
  const button = short('Edit contacts', n === 1 ? 'Edit contact' : 'Edit ' + n + ' contacts', () =>
    openDrawing(m)
  )
  const bar = row(
    'contact-link',
    button,
    rake && choice(m, 'direction', { arrows: false }),
    grainOutput(m),
    big && gap(),
    big && available(editor.session, m, 'seed') && pair(m, 'seed')
  )
  return row('module-content', div('display', rake ? rakeStrip(m) : strokes(m), bar))
}
