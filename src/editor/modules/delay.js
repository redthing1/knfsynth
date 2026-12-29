import { math } from '../../host/wasm/module.js'
import { echoLimit, echoOffset } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { resetGesture } from '../fabric/input.js'
import { ms } from '../fabric/parameter.js'
import { row, span } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { param, signal, tempo } from '../workspace/context.js'
import { drag, plotField } from '../workspace/controls.js'
import { showParam } from '../workspace/readout.js'
import { live, motion } from '../workspace/live.js'
import { insertButton } from '../workspace/insert_actions.js'
import { shortcut } from '../workspace/flow.js'
import { tap } from '../workspace/listening.js'

export function repeatPath(m) {
  const label = tap(m, 'repeats')
  label.append(span('', 'Repeats'))
  const path = row('repeat-fx')
  for (const fx of m.fx) path.append(shortcut(fx))
  const add = insertButton(m, { name: 'Process each repeat', text: m.fx.length ? '+' : '+ FX' })
  return row('repeat-path', label, path, add)
}

const x = (seconds) => ((seconds * 360000) / echoLimit).toFixed(2)

function repeats(arrivals, side) {
  let d = ''
  for (let i = 0; i < arrivals.length; i += 3) {
    const height = Math.min(1, arrivals[i + (side < 0 ? 1 : 2)])
    if (height > 0.02) d += 'M' + x(arrivals[i]) + ' 50v' + side * 43 * height
  }
  return d
}

export function delayPlot(m) {
  const g = canvas('Time or Offset ↔ · Feedback ↕', 'echo')
  const grid = g.trace('gate-line')
  const left = g.trace('delay-line')
  const right = g.trace('delay-line motion-line')
  const time = g.handle('Time', 'node delay')
  const offset = g.handle('Offset', 'node delay offset')
  const taps = {}
  let first, second
  let lastBpm
  const paint = (info) => {
    const bpm = tempo()
    let changed = lastBpm !== bpm
    for (const key of ['time', 'sync', 'spread', 'feedback', 'width']) {
      const value = signal(m, key, info?.controls)
      if (value !== taps[key]) changed = true
      taps[key] = value
    }
    if (!changed) return
    lastBpm = bpm

    const [l, r, , arrivals] = math.echo(taps, bpm)
    const beats = taps.sync ? Math.min(32, Math.floor((echoLimit * bpm) / 60000)) : 0
    grid(Array.from({ length: beats }, (_, i) => 'M' + x(((i + 1) * 60) / bpm) + ' 0V100').join(''))
    left(repeats(arrivals, -1))
    right(repeats(arrivals, 1))
    first = (1000 * l) / echoLimit
    second = (1000 * r) / echoLimit
    time(first, 0.07)
    offset(second, 0.93)
    const labels = [ms(l * 1000)]
    if (ms(r * 1000) !== labels[0]) labels.push(ms(r * 1000))
    g.text(labels.join(' / ') + (Math.max(l, r) * 1000 >= echoLimit ? ' max' : ''))
  }
  live(g, () => paint(null))
  motion(g, paint)
  const rightTap = (q) => q.y > 0.5 && Math.abs(q.x - second) * q.w < 17
  plotField(g, m, (q) =>
    rightTap(q) ? 'spread' : Math.abs(q.x - first) * q.w < 17 ? 'time' : 'feedback'
  )
  resetGesture(g, (e) => g.fieldAt({ x: e.clientX, y: e.clientY }))
  return drag(
    g,
    'Delay and feedback',
    (q) => ({ key: rightTap(q) ? 'spread' : 'time' }),
    (q, edit) => {
      if (!edit.control) {
        const dx = Math.abs(q.dx * q.w)
        const dy = Math.abs(q.dy * q.h)
        if (Math.max(dx, dy) < 2) return
        edit.vertical = dy > dx
        const key = edit.vertical ? 'feedback' : edit.key
        const control = (edit.control = param(m, key))
        if (key === 'time' && !control.stops) {
          edit.move = (p) => control.set(control.value + p.travel('x').stepX * echoLimit)
        } else {
          const size = edit.vertical ? q.h : q.w
          const span = key === 'spread' ? first * echoOffset * (control.max - control.min) : 1
          const move = plotAxis(control, size, Math.max(92, size * span))
          edit.move = (p) =>
            move(edit.vertical ? -p.dy : p.dx, p.travel(edit.vertical ? 'y' : 'x').fine)
        }
      }
      edit.move(q)
      showParam(edit.control)
    }
  )
}
