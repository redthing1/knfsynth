import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { ms } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { editor, signal, val } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { live, activePlot } from '../workspace/live.js'

// a fixed logarithmic clock keeps the first few milliseconds editable
// beside a long tail. the two curves fall from 0 to -60 dB.
const scale = Math.log1p((defs.room.time.max + defs.room.decay.max) / 12)
const x = (t) => 0.035 + (0.93 * Math.log1p(t / 12)) / scale
const timeAt = (u) => 12 * Math.expm1(((u - 0.035) * scale) / 0.93)
const point = (t) => (360 * x(t)).toFixed(2)

function fall(start, duration) {
  let path = 'M' + point(start) + ' 10'
  for (let i = 1; i <= 32; i++) {
    const fraction = (i / 32) ** 2
    path += 'L' + point(start + duration * fraction) + ' ' + (10 + 80 * fraction).toFixed(2)
  }
  return path
}

export function room(m) {
  const plot = canvas(
    'First reflections · drag for pre-delay and size. Tail · drag for decay and brightness.',
    'room'
  )
  const shade = plot.trace('shade')
  const bars = plot.trace('reflections')
  const bright = plot.trace('motion-line')
  const low = plot.trace()
  const early = plot.handle('First reflection', 'node delay')
  const late = plot.handle('Decay')
  const model = {}
  let rate
  function paint(info) {
    const hz = editor.audio?.sampleRate || 48000
    let changed = hz !== rate
    for (const key of ['size', 'time', 'decay', 'damp']) {
      const value = signal(m, key, info?.controls)
      if (value !== model[key]) changed = true
      model[key] = value
    }
    if (!changed) return
    rate = hz
    const { arrivals, decay, treble } = math.room(model, rate)
    const first = arrivals[0]
    const path = fall(first, decay)
    bars(
      Array.from(
        arrivals,
        (t) => 'M' + point(t) + ' 91V' + (17 + (70 * (t - first)) / decay).toFixed(2)
      ).join('')
    )
    shade(path + 'H' + point(first) + 'Z')
    low(path)
    bright(fall(first, treble))
    early(x(first), 0.1)
    late(x(first + decay), 0.9)
    plot.text('Treble ' + ms(treble))
  }
  live(plot, () => paint(null))
  activePlot(plot, m, paint)

  drag(
    plot,
    'Room',
    (p) => {
      const { arrivals, decay } = math.room(m, rate)
      const first = arrivals[0]
      const front = p.x < (x(first) + x(first + decay)) * 0.5
      return front
        ? {
            at: first,
            key: 'time',
            start: val(m, 'time'),
            vertical: 'size',
            height: val(m, 'size')
          }
        : {
            at: first + decay,
            key: 'decay',
            start: val(m, 'decay'),
            vertical: 'damp',
            height: val(m, 'damp')
          }
    },
    (p, from) => {
      const offset = timeAt(x(from.at) + p.dx) - from.at
      editor.session.update(m, from.key, from.start + offset)
      const direction = from.key === 'time' ? -1 : 1
      editor.session.update(m, from.vertical, from.height + direction * 100 * p.dy)
    }
  )
  return plot
}
