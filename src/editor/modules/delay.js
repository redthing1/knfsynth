import { math } from '../../host/wasm/module.js'
import { echoLimit, echoOffset, tapKeys } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { resetGesture } from '../fabric/input.js'
import { ms } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { echoSpan } from '../model/timing.js'
import { editor, signal, tempo } from '../workspace/context.js'
import { dragAxis, plotField } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'

const timing = ['time', 'sync', 'spread', 'feedback', 'width', ...tapKeys]

function repeats(arrivals, side, x) {
  let d = ''
  for (let i = 0; i < arrivals.length; i += 3) {
    const height = Math.min(1, arrivals[i + (side < 0 ? 1 : 2)])
    if (height > 0.02) d += 'M' + x(arrivals[i]) + ' 50v' + side * 43 * height
  }
  return d
}

// Recalculate arrivals only when a control or the host tempo changes.
export function delayRuler(m, draw) {
  const taps = {}
  let lastBpm, held
  return (info, force = false) => {
    const bpm = tempo()
    const frames = (info || editor.audio?.info)?.frozen?.[m.id]
    let changed = force || lastBpm !== bpm || held?.[0] !== frames?.[0] || held?.[1] !== frames?.[1]
    for (const key of timing) {
      const value = signal(m, key, info?.controls)
      if (value !== taps[key]) changed = true
      taps[key] = value
    }
    if (!changed) return
    lastBpm = bpm
    held = frames
    draw(
      taps,
      bpm,
      held?.map((n) => n / editor.audio.sampleRate),
      !!info
    )
  }
}

export function delayPlot(m) {
  const g = canvas('Time or Offset ↔ · Feedback ↕', 'echo')
  const grid = g.trace('gate-line')
  const left = g.trace('delay-line')
  const right = g.trace('delay-line motion-line')
  const lock = g.trace('frozen-loop')
  const time = g.handle('Time', 'node delay')
  const offset = g.handle('Offset', 'node delay offset')
  let first,
    second,
    span = echoLimit
  const x = (seconds) => ((seconds * 360000) / span).toFixed(2)
  const paint = delayRuler(m, (taps, bpm, held, playing) => {
    const [l, r, , arrivals] = math.echo(taps, bpm)
    // A moving time source can expand the view, never pump it in and out.
    if (!g.hasAttribute('data-active')) {
      const next = echoSpan(Math.max(l, r, ...(held || [])) * 1000, span)
      span = playing && first != null ? Math.max(span, next) : next
    }
    const beats = taps.sync ? Math.min(32, Math.floor((span * bpm) / 60000)) : 0
    grid(Array.from({ length: beats }, (_, i) => 'M' + x(((i + 1) * 60) / bpm) + ' 0V100').join(''))
    left(repeats(arrivals, -1, x))
    right(repeats(arrivals, 1, x))
    first = (1000 * l) / span
    second = (1000 * r) / span
    time(first, 0.07)
    offset(second, 0.93)
    lock(held ? 'M' + x(held[0]) + ' 5V50M' + x(held[1]) + ' 50V95' : '')
    const times = held || [l, r]
    const labels = [...new Set(times.map((t) => ms(t * 1000)))]
    const limit = !held && Math.max(l, r) * 1000 >= echoLimit
    g.text((held ? 'Held ' : '') + labels.join(' / ') + (limit ? ' max' : ''))
  })
  live(g, () => paint(null))
  motion(g, (info) => paint(info))
  const rightTap = (q) => q.y > 0.5 && Math.abs(q.x - second) * q.w < 17
  plotField(g, m, (q) =>
    rightTap(q) ? 'spread' : Math.abs(q.x - first) * q.w < 17 ? 'time' : 'feedback'
  )
  resetGesture(g, (e) => g.fieldAt({ x: e.clientX, y: e.clientY }))
  return dragAxis(
    g,
    m,
    'Delay and feedback',
    (q) => (rightTap(q) ? 'spread' : 'time'),
    'feedback',
    (key, control, q) => {
      if (key === 'time' && !control.stops)
        return (p) => control.set(control.value + p.travel('x').stepX * span)
      if (key === 'feedback') return
      const reach = key === 'spread' ? first * echoOffset * (control.max - control.min) : 1
      const move = plotAxis(control, q.w, Math.max(92, q.w * reach))
      return (p) => move(p.dx, p.travel('x').fine)
    },
    () => paint(null, true)
  )
}
