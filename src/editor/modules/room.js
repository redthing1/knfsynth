import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { div, row, span, gap } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { Parameter, ms } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { editor, param } from '../workspace/context.js'
import { drag, dragAxis, plotField, pair } from '../workspace/controls.js'
import { tap } from '../workspace/listening.js'
import { live, motion, plotChanges } from '../workspace/live.js'
import { read } from '../workspace/readout.js'
import { freeze } from './feedback.js'
import { frequencyGrid } from './filter/curve.js'
import { plotHandles } from './handles.js'

// A logarithmic clock keeps the first few milliseconds editable
// beside a long tail. Each curve falls from 0 to −60 dB.
const scale = Math.log1p((defs.room.time.max + defs.room.decay.max) / 12)
const x = (t) => 0.035 + (0.93 * Math.log1p(t / 12)) / scale
const timeAt = (u) => 12 * Math.expm1(((u - 0.035) * scale) / 0.93)
const point = (t) => (360 * x(t)).toFixed(2)

// The room and its floor plan read one geometry, including modulation.
function trackRoom(plot, m, draw, axis) {
  const keys = ['size', 'decay', 'bassTime', 'damp']
  if (axis) keys.push('bassFreq', 'dampFreq')
  else keys.push('time', 'bloom', 'position', 'distance', 'balance')
  const update = plotChanges(m, keys, (model, rate, held) => {
    const grid = axis && frequencyGrid(axis, [], rate, 128)
    draw(math.room(model, rate, grid?.hz), held, model, grid)
  })
  function paint(info) {
    update(info, !!(info || editor.audio?.info)?.frozen?.[m.id])
  }
  live(plot, () => paint(null))
  motion(plot, paint)
}

function fall(start, duration, path = 'M' + point(start) + ' 10') {
  for (let i = 1; i <= 32; i++) {
    const fraction = (i / 32) ** 2
    path += 'L' + point(start + duration * fraction) + ' ' + (10 + 80 * fraction).toFixed(2)
  }
  return path
}

// Find the peak on the engine's curve, including partial diffusion stages.
function bloomAt(rise) {
  if (rise <= 0) return 0
  let lo = 0
  let hi = 100
  while (hi - lo > 0.1) {
    const bloom = (lo + hi) / 2
    if (math.room({ bloom }).rise < rise) lo = bloom
    else hi = bloom
  }
  return Math.round((lo + hi) * 5) / 10
}

export function room(m) {
  const plot = canvas('Pre-delay, Bloom or Decay ↔ · Size or Damp ↕', 'room')
  const shade = plot.trace('shade')
  const bars = plot.trace('reflections')
  const walls = plot.trace('first-reflections')
  const bright = plot.trace('motion-line')
  const bottom = plot.trace('bass-decay')
  const body = plot.trace()
  const lock = plot.trace('frozen-loop')
  const early = plot.handle('Pre-delay', 'node delay')
  const swell = plot.handle('Bloom')
  const late = plot.handle('Decay')
  let first, peak, end
  trackRoom(plot, m, ({ arrivals, decay, bass, treble, rise, early: rays }, held) => {
    first = arrivals[0]
    peak = first + rise
    end = peak + decay
    const ramp = `M${point(first)} 90Q${point(first + rise * 0.18)} 10 ${point(peak)} 10`
    const path = fall(peak, decay, ramp)
    bars(
      Array.from(
        arrivals,
        (t) => 'M' + point(t + rise) + ' 90V' + (17 + (70 * (t - first)) / decay).toFixed(2)
      ).join('')
    )
    walls(
      rays
        .map((r) => (r.ms ? 'M' + point(r.ms) + ' 90v-' + 76 * Math.hypot(r.left, r.right) : ''))
        .join('')
    )
    shade(path + 'Z')
    body(path)
    bottom(bass === decay ? '' : fall(peak, bass))
    bright(fall(peak, treble))
    early(x(first), 0.9)
    swell(x(peak), 0.1)
    late(x(end), 0.9)
    lock(held ? 'M' + point(peak) + ' 10H360' : '')
    const low = bass === decay ? '' : 'Bass ' + ms(bass) + ' · '
    plot.text(held ? '' : low + 'High ' + ms(treble))
  })

  const front = (q) => q.x < (x(peak) + x(end)) / 2
  const across = (q) => (!front(q) ? 'decay' : q.y < 0.5 ? 'bloom' : 'time')
  const up = (q) => (front(q) ? 'size' : 'damp')
  plotField(plot, m, (q) => (q.y < 0.29 || q.y > 0.71 ? across(q) : up(q)))
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return dragAxis(plot, m, 'Room', across, up, (key, control, q) => {
    if (key === 'size') return
    if (key === 'damp') {
      const move = plotAxis(control, q.h)
      return (p) => move(p.dy, p.travel('y').fine)
    }
    const at = key === 'time' ? first : key === 'bloom' ? peak : end
    const start = control.value
    const rise = peak - first
    return (p) => {
      const offset = timeAt(x(at) + p.travel('x').dx) - at
      control.set(key === 'bloom' ? bloomAt(rise + offset) : start + offset)
    }
  })
}

// The two handles set the end points of the shelves. Their slopes overlap,
// so draw the actual decay between them instead of joining dots.
export function absorption(m) {
  const plot = canvas('Frequency ↔ · Decay ↕', 'room-tone')
  const axis = new Parameter(defs.filter.cut)
  const octave = 0.16
  const height = (ratio) => 0.33 - octave * Math.log2(ratio)
  const fall =
    height(math.room({ decay: 1000, damp: defs.room.damp.max }).treble / 1000) - height(1)
  plot.trace('base-line')(plotPoint(0, height(1)) + 'H360')
  const line = plot.trace()
  function shelf(edge, amount, label, style) {
    return {
      edge: param(m, edge),
      amount: param(m, amount),
      handle: plot.handle(label, 'node ' + style),
      guide: plot.trace(style)
    }
  }
  const low = shelf('bassFreq', 'bassTime', 'Bass time', 'bass-decay')
  const high = shelf('dampFreq', 'damp', 'Damp', 'motion-line')
  const grips = plotHandles(plot, [low, high], (s) => s.position)
  const nearest = (q) => grips.closest(low, q)
  const text = span('arrival-time')
  const tail = tap(m, 'tail')
  tail.append(span('tap-name', 'Tail'))
  const tools = row('feedback-path', tail, text, gap(), freeze(m))
  trackRoom(
    plot,
    m,
    ({ curve, bass, decay, treble }, held, model, grid) => {
      const at = (s, hz, time, end) => {
        const x = axis.fraction(hz)
        const y = height(time / decay)
        s.position = { x, y }
        s.guide(plotPoint(x, y, true) + 'H' + end)
      }
      at(low, model.bassFreq, bass, 0)
      at(high, model.dampFreq, treble, 360)
      line(grid.x.map((x, i) => plotPoint(x, height(curve[i] / decay))).join(''))
      grips.position()
      text.textContent = held ? 'Frozen' : 'Bass ' + ms(bass) + ' · High ' + ms(treble)
    },
    axis
  )

  plotField(plot, m, (q) => {
    const s = nearest(q)
    return Math.abs(q.y - s.grip.y) < 0.23 ? s.amount.key : s.edge.key
  })
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  drag(
    plot,
    'Room tone',
    (q) => {
      const s = nearest(q)
      return { s, x: axis.fraction(s.edge.value), y: s.amount.value }
    },
    (q, { s, x, y }) => {
      const { dx, dy, stepX, stepY } = q.travel()
      if (stepX) s.edge.set(axis.at(x + dx))
      if (stepY) {
        if (s === low) {
          const ratio = y * 2 ** (-dy / octave)
          s.amount.set(Math.abs(ratio - 1) < 0.04 && !q.ev.shiftKey ? 1 : ratio)
        } else s.amount.set(y + (dy * s.amount.max) / fall)
      }
      read(s.amount.name, s.amount.format() + ' · ' + s.edge.format())
    }
  )
  return row(
    'module-content',
    div('display', plot, tools),
    div('parameters', pair(m, 'bassFreq', 'Bass'), pair(m, 'dampFreq', 'High'), pair(m, 'cut'))
  )
}

export function place(m) {
  const plot = canvas('Drag the source · Side ↔ · Depth ↕', 'room-place')
  const direct = plot.trace('direct-path')
  const paths = []
  const origin = plot.handle('Listener', 'ear-point')
  const dot = plot.handle('Source', 'node source-point')
  const time = span('arrival-time')
  const early = tap(m, 'early')
  early.append(span('', 'Early'))
  const tools = row('feedback-path', early, time, gap(), freeze(m))
  const side = param(m, 'position')
  const depth = param(m, 'distance')
  let stage
  trackRoom(plot, m, (geometry) => {
    stage = geometry
    const { source, listener, early } = stage
    origin(listener.x, listener.y)
    dot(source.x, source.y)
    const start = plotPoint(source.x, source.y, true)
    const end = plotPoint(listener.x, listener.y, false)
    direct(start + end)
    // Floor and ceiling project onto the direct line in plan view.
    for (const [i, ray] of early.entries()) {
      if (!ray.contact) continue
      const { x, y } = ray.contact
      const path = (paths[i] ??= plot.trace('wall-path'))
      path(ray.ms ? start + plotPoint(x, y, false) + end : '')
      path.element.style.opacity = 0.2 + Math.hypot(ray.left, ray.right)
    }
    const first = Math.min(...early.map((r) => r.ms))
    time.textContent = first ? ms(first) : 'Drag the dot'
  })
  plotField(plot, m, (q) => (Math.abs(q.x - 0.5) > 0.23 ? 'position' : 'distance'))
  const home = {
    reset() {
      const s = editor.session
      s.begin('Centre source')
      side.reset()
      depth.reset()
      s.finish()
    }
  }
  resetGesture(plot, () => home)
  drag(
    plot,
    'Place source',
    (q) => {
      const { source, listener, reach } = stage
      const close = Math.hypot((q.x - source.x) * q.w, (q.y - source.y) * q.h) < 10 || q.ev.shiftKey
      return {
        side: close ? side.value : (100 * (q.x - listener.x)) / reach.x,
        depth: close ? depth.value : (100 * (listener.y - q.y)) / reach.y
      }
    },
    (q, start) => {
      const { dx, dy, fine } = q.travel()
      const next = start.side + (100 * dx) / stage.reach.x
      side.set(!fine && Math.abs(next) < 3 ? 0 : next)
      depth.set(start.depth - (100 * dy) / stage.reach.y)
      read('Place', side.format(side.value) + ' · ' + depth.format(depth.value))
    }
  )
  return row(
    'module-content',
    div('display', plot, tools),
    div('parameters', pair(m, 'time', 'Pre'), pair(m, 'cut'))
  )
}
