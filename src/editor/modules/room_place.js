import { div, row, span, gap, short } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { ms } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { hasEarly } from '../model/assignment.js'
import { roomStart } from '../model/effect_recipes.js'
import { editor, param } from '../workspace/context.js'
import { drag, pair, plotField } from '../workspace/controls.js'
import { live } from '../workspace/live.js'
import { tap } from '../workspace/listening.js'
import { read } from '../workspace/readout.js'
import { freeze } from './feedback.js'
import { trackRoom } from './room.js'

// both projections show the same six arrivals. keep space to grab the
// source even in a very narrow room by using the controls' log scales.
function view(title, cls) {
  const plot = canvas(title, cls)
  const frame = plot.trace('room-frame')
  const direct = plot.trace('direct-path')
  const ear = plot.handle('Listener', 'ear-point')
  const dot = plot.handle('Source', 'node source-point')
  const paths = []
  function draw(left, top, right, bottom, source, listener) {
    const a = plotPoint(source.x, source.y, true)
    const b = plotPoint(listener.x, listener.y, false)
    frame(
      plotPoint(left, top, true) + 'H' + 360 * right + 'V' + 100 * bottom + 'H' + 360 * left + 'Z'
    )
    direct(a + b)
    ear(listener.x, listener.y)
    dot(source.x, source.y)
    return (index, ray, contact) => {
      const path = (paths[index] ??= plot.trace('wall-path'))
      path(ray.ms ? a + plotPoint(contact.x, contact.y, false) + b : '')
      path.element.style.opacity = Math.min(1, 1.3 * Math.sqrt(Math.hypot(ray.left, ray.right)))
    }
  }
  return { plot, draw }
}

function plan(m) {
  const { plot, draw } = view('Drag the source or side walls', 'room-place')
  const side = param(m, 'position')
  const depth = param(m, 'distance')
  const span = param(m, 'wallSpan')
  const left = plot.handle('Wall span', 'node wall-grip')
  const right = plot.handle('Wall span', 'node wall-grip')
  let stage, half, dot
  const top = 0.06,
    height = 1 - 2 * top
  const travel = 0.23
  const project = ({ x, y }) => ({ x: 0.5 + 2 * half * (x - 0.5), y: top + height * y })
  function paint(geometry, model) {
    stage = geometry
    half = 0.24 + travel * span.fraction(model.wallSpan)
    dot = project(stage.source)
    left(0.5 - half, 0.5)
    right(0.5 + half, 0.5)
    const ray = draw(0.5 - half, top, 0.5 + half, 1 - top, dot, project(stage.listener))
    stage.early.forEach((r, i) => {
      if (r.contact) ray(i, r, project(r.contact))
    })
  }

  const near = (p) => Math.hypot((p.x - dot.x) * p.w, (p.y - dot.y) * p.h) < 10
  const wall = (p) => !near(p) && (Math.abs(p.x - 0.5) - half) * p.w >= -6
  plotField(plot, m, (p) =>
    wall(p) ? 'wallSpan' : Math.abs(p.x - 0.5) > half / 2 ? 'position' : 'distance'
  )
  const home = {
    reset() {
      const s = editor.session
      s.begin('Centre source')
      side.reset()
      depth.reset()
      s.finish()
    }
  }
  resetGesture(plot, (e) =>
    plot.fieldAt({ x: e.clientX, y: e.clientY })?.key === 'wallSpan' ? span : home
  )
  drag(
    plot,
    'Place source',
    (p) => {
      if (wall(p)) return { edge: Math.sign(p.x - 0.5), at: span.fraction() }
      const { listener, reach } = stage
      const close = near(p) || p.ev.shiftKey
      const x = 0.5 + (p.x - 0.5) / (2 * half)
      const y = (p.y - top) / height
      return {
        side: close ? side.value : (100 * (x - listener.x)) / reach.x,
        depth: close ? depth.value : (100 * (listener.y - y)) / reach.y,
        width: 2 * half * reach.x,
        height: height * reach.y
      }
    },
    (q, start) => {
      const { dx, dy, fine } = q.travel()
      if (start.edge) {
        span.set(span.at(start.at + (start.edge * dx) / travel))
        return read(span.name, span.format())
      }
      const next = start.side + (100 * dx) / start.width
      side.set(!fine && Math.abs(next) < 3 ? 0 : next)
      depth.set(start.depth - (100 * dy) / start.height)
      read('Place', side.format() + ' · ' + depth.format())
    }
  )
  return { plot, paint }
}

function elevation(m) {
  const { plot, draw } = view('Drag the ceiling ↕', 'room-height')
  const grip = plot.handle('Ceiling', 'node roof-grip')
  const ceiling = param(m, 'ceiling')
  const travel = 0.49
  function paint(stage, model) {
    const roof = 0.55 - travel * ceiling.fraction(model.ceiling)
    const floor = 0.94
    const half = stage.separation ? 0.21 + 0.17 * stage.separation : 0
    const ear = { x: 0.5 + half, y: 0.74 }
    const source = { x: 0.5 - half, y: ear.y }
    const ray = draw(0.04, roof, 0.96, floor, source, ear)
    ray(0, stage.early.at(-2), { x: 0.5, y: floor })
    ray(1, stage.early.at(-1), { x: 0.5, y: roof })
    grip(0.5, roof)
  }
  plotField(plot, m, () => 'ceiling')
  resetGesture(plot, () => ceiling)
  drag(
    plot,
    'Ceiling',
    () => ceiling.fraction(),
    (p, start) => {
      ceiling.set(ceiling.at(start - p.travel('y').dy / travel))
      read(ceiling.name, ceiling.format())
    }
  )
  return { plot, paint }
}

export function returns(m, { time, tool } = {}) {
  const early = tap(m, 'early')
  const late = tap(m, 'late')
  early.append(span('', 'Early'))
  late.append(span('', 'Late'))
  const add = short('Place the source in front of the listener', '+ Early', () => {
    const s = editor.session
    s.begin('Add early reflections')
    s.update(m, 'distance', roomStart.distance)
    if (s.val(m, 'balance') === 100) s.update(m, 'balance', 0)
    s.finish()
  })
  const tools = row('feedback-path', tool, add, early, time, late, gap(), freeze(m))
  return live(tools, () => {
    const s = editor.session
    const placed = hasEarly(s, m)
    early.hidden = !placed && !(s.monitor === m.id && s.band === 'early')
    add.hidden = !early.hidden
  })
}

export function place(m) {
  const map = plan(m)
  const section = elevation(m)
  const views = div('room-views listen-across', map.plot, section.plot)
  views.dataset.band = 'early'
  const time = span('arrival-time')
  live(views, () => {
    if (hasEarly(editor.session, m)) views.dataset.listen = m.id
    else delete views.dataset.listen
  })
  trackRoom(map.plot, m, (stage, held, model) => {
    map.paint(stage, model)
    section.paint(stage, model)
    const first = stage.firstReflection
    time.textContent = first ? ms(first) : ''
    time.title = first ? 'First reflection' : ''
  })
  return row(
    'module-content',
    div('display', views, returns(m, { time })),
    div(
      'parameters',
      pair(m, 'wallSpan', 'Span'),
      pair(m, 'ceiling'),
      pair(m, 'time', 'Pre'),
      pair(m, 'cut')
    )
  )
}
