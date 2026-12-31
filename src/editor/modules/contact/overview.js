import { plotAxis } from '../../fabric/adjustment.js'
import { available } from '../../model/assignment.js'
import { editor, val } from '../../workspace/context.js'
import { drawingButton } from '../../library/browser.js'
import { contact } from '../../model/contact.js'
import { hitOutput } from '../hit_input.js'
import { rakeStrip } from './rake.js'
import { div, row, short, gap } from '../../fabric/elements.js'
import { ms } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { dragAxis, pair, plotField, choice } from '../../workspace/controls.js'
import { openDrawing } from '../../workspace/navigation.js'
import { activePlot, live } from '../../workspace/live.js'
import { select, points, performedContacts, name, index, listenContacts } from './state.js'
import { contactTrace } from './trace.js'
import { markMenu } from './steps.js'

function strokes(m) {
  const timed = available(editor.session, m, 'spacing')
  const across = timed ? 'spacing' : 'stretch'
  const g = canvas(
    (timed ? 'Spacing' : 'Stretch') +
      ' ↔ · Pitch ↕ · M for one hit · Shift through part · Enter to edit',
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

  function edit(i) {
    select(m, i)
    openDrawing(m)
  }
  listenContacts(g, m, m, nearest, edit)
  plotField(g, m, ({ y }) => (y < 0.24 ? across : 'pitch'))
  markMenu(g, m, nearest)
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
    edit(pick(e))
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
    drawingButton(m),
    button,
    rake && choice(m, 'direction', { arrows: false }),
    hitOutput(m),
    big && gap(),
    big && available(editor.session, m, 'seed') && pair(m, 'seed')
  )
  return row('module-content', div('display', rake ? rakeStrip(m) : strokes(m), bar))
}
