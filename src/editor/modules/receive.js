import { div, row, span } from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { canvas, plotPoint, fill } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { get, part, partName, val } from '../workspace/context.js'
import { keepHeld } from '../workspace/capture.js'
import { listenLabel } from '../workspace/listen_path.js'
import { listenInput } from '../workspace/listen_input.js'
import { motion } from '../workspace/live.js'

const height = (peak) => 0.95 - 0.9 * clamp(1 + Math.log10(Math.max(peak, 0.001)) / 3)

function instruction(from, to, held) {
  if (!from) return 'Choose an input'
  const join = held ? ', then ' : ' + '
  if (to.pad) return 'Play ' + partName(from) + join + partName(to)
  if (!held && from.keyLow <= to.keyHigh && to.keyLow <= from.keyHigh) return 'Play a key'
  const key = (part, pitch) => midi(clamp(pitch, part.keyLow, part.keyHigh))
  return 'Play ' + key(from, 36) + join + key(to, held ? 60 : 50)
}

export function receiveBody(m) {
  const held = val(m, 'clock') !== 0
  const target = partName(part(m.id))
  const keep = held && keepHeld(m)
  const heading = row(
    'detector-input',
    span('receive-from', 'From'),
    listenInput(m),
    span('receive-to', '→ ' + target),
    held ? keep : span('receive-window', '2 s')
  )
  const hintText = held
    ? 'Input and captured sound'
    : 'Input and output · M for output · Shift for input'
  const plot = listenLabel(canvas(hintText, 'receive-levels'), m)
  const selected = held && plot.trace('receive-cut')
  const source = plot.trace('incoming')
  const answer = plot.trace()
  const history = []
  const cursor = held && plot.trace('receive-head')
  const hint = instruction(get(m.listen), part(m.id), held)
  let duration = 0
  let last = -Infinity
  plot.text(hint)

  // The sender can go silent long before the last string stops ringing.
  motion(plot, ({ seconds: now, levels, captured, cursor: heads }) => {
    const { input = 0, output = 0 } = levels?.[m.id] || {}
    if (now < history.at(-1)?.time) {
      last = -Infinity
      history.length = 0
    }
    if (held) {
      // Shade the cut Keep will save. A later finger can be reading
      // outside that cut, so position its head independently.
      const cut = captured?.[m.id]
      const right = cut ? 1 - (cut.age + cut.back) / 2 : 0
      const left = cut ? right - cut.length / 2 : 0
      const position = heads?.[m.id]
      const x = cut && position != null ? 1 - (cut.age + position) / 2 : -1
      selected(
        right > 0
          ? plotPoint(Math.max(0, left), 0, true) + 'V100' + plotPoint(right, 1, false) + 'V0Z'
          : ''
      )
      cursor(x >= 0 ? plotPoint(x, 0, true) + 'V100' : '')
      const ms = Math.round((cut?.length || 0) * 1000)
      if (keep && ms !== duration) {
        duration = ms
        keep.title = ms ? 'Keep ' + ms + ' ms as a mono take' : keep.getAttribute('aria-label')
      }
    }
    if (input > 0.001 || output > 0.001) last = now
    while (history.length && history[0].time < now - 2) history.shift()
    if (now - last >= 2) {
      history.length = 0
      plot.text(duration ? duration + ' ms held' : hint)
      source('')
      answer('')
      return
    }
    if (now === history.at(-1)?.time) return
    plot.text('')
    history.push({ time: now, input, output })
    const start = Math.max(0, 1 - (now - history[0].time) / 2 - 0.01)
    let a = plotPoint(0, height(0)) + plotPoint(start, height(0), false)
    let b = a
    for (const sample of history) {
      const x = 1 - (now - sample.time) / 2
      a += plotPoint(x, height(sample.input), false)
      b += plotPoint(x, height(sample.output), false)
    }
    source(fill(a))
    answer(b)
  })
  return div('module-content receive-display', heading, plot)
}
