import { math } from '../../host/wasm/module.js'
import { echoLimit } from '../../knf/patch/catalog.js'
import { ms } from '../fabric/parameter.js'
import { row, span } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { scaledTime } from '../model/timing.js'
import { editor, signal, tempo } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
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

function repeats(seconds, feedback, side) {
  let d = ''
  for (let i = 1; i <= 12 && seconds * i <= echoLimit / 1000; i++)
    d += 'M' + x(seconds * i) + ' 50v' + side * 45 * feedback ** (i - 1)
  return d
}

export function delayPlot(m) {
  const g = canvas('Time ↔ · Feedback ↕', 'echo')
  const grid = g.trace('gate-line')
  const left = g.trace('delay-line')
  const right = g.trace('delay-line dim')
  const taps = {}
  let lastBpm
  const paint = (info) => {
    const bpm = tempo()
    let changed = lastBpm !== bpm
    for (const key of ['time', 'sync', 'spread', 'feedback']) {
      const value = signal(m, key, info?.controls)
      if (value !== taps[key]) changed = true
      taps[key] = value
    }
    if (!changed) return
    lastBpm = bpm

    const [l, r, feedback] = math.echo(taps, bpm)
    const beats = taps.sync ? Math.min(32, Math.floor((echoLimit * bpm) / 60000)) : 0
    grid(Array.from({ length: beats }, (_, i) => 'M' + x(((i + 1) * 60) / bpm) + ' 0V100').join(''))
    left(repeats(l, feedback, -1))
    right(repeats(r, feedback, 1))
    const labels = [ms(l * 1000)]
    if (ms(r * 1000) !== labels[0]) labels.push(ms(r * 1000))
    g.text(labels.join(' / ') + (Math.max(l, r) * 1000 >= echoLimit ? ' max' : ''))
  }
  live(g, () => paint(null))
  motion(g, paint)
  drag(
    g,
    'Delay and feedback',
    () => true,
    (q) => {
      const stretch = scaledTime(editor.session, m, 'time', tempo())
      editor.session.update(m, 'time', (q.x * echoLimit) / stretch)
      editor.session.update(m, 'feedback', 100 * (1 - q.y))
    }
  )
  return g
}
