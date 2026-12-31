import { div, span, cmd } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { freq, midi } from '../../fabric/parameter.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { bank } from '../../model/bank.js'
import { notes } from '../../model/notes.js'
import { clamp } from '../../model/patch.js'
import { editor } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { live } from '../../workspace/live.js'
import { measure } from './playback.js'
import { data, frame, height, index, values } from './state.js'

const range = values.Tune.max
const travel = 2 * (range + 100)
const position = (cents) => 0.5 + cents / travel
const offset = (x) => (x - 0.5) * travel

function keyRange(base) {
  return [Math.ceil(base - range / 100), Math.floor(base + range / 100)]
}

function keyStrip(plot) {
  const row = div('pitch-keys')
  plot.append(row)
  const keys = []
  let previous
  return (base, current) => {
    if (base !== previous) {
      previous = base
      keys.length = 0
      const [low, high] = keyRange(base)
      for (let k = low; k <= high; k++) {
        const name = midi(k)
        const key = span(name.includes('#') ? 'sharp' : '', k % 12 === 0 ? name : '')
        key.style.left = 100 * position((k - base) * 100) + '%'
        key.style.width = 10000 / travel + '%'
        key.title = name
        keys.push({ key, k })
      }
      row.replaceChildren(...keys.map(({ key }) => key))
    }
    for (const { key, k } of keys) key.classList.toggle('chosen', k === Math.round(current))
  }
}

// keep the scale centred on the unbent harmonic. the ticks below it
// play equal-tempered pitches while the upper plot tunes continuously.
export function pitchPlot(m) {
  const plot = canvas('Drag to tune · Tap a note · M to listen', 'partial-pitch')
  plot.dataset.listen = m.id
  plot.dataset.band = 'partial'
  const nearby = plot.trace('pitch-neighbours')
  const played = plot.trace()
  const dot = plot.handle('Tune')
  const drawKeys = keyStrip(plot)
  const put = (i, v) =>
    editor.session.reshape(m, (drawing) => {
      drawing.offsets[i] = clamp(v, -range, range)
    })
  let base
  live(plot, () => {
    const region = measure(m)
    const i = index(m)
    const pitch = bank.tuning(data(m), i, region)
    const cents = data(m).offsets[i]
    const x = position(cents)
    // a division to remove detune can leave an octave boundary just out of range.
    base = Number(notes.pitch(pitch.to(0)).toFixed(7))
    const note = base + cents / 100
    const tone = (x, y) => plotPoint(x, 0.72, true) + plotPoint(x, y)
    const { levels } = frame(m)
    let others = ''
    for (let j = 0; j < levels.length; j++) {
      if (j === i || !levels[j]) continue
      const at = position(100 * (notes.pitch(bank.frequency(region, j)) - base))
      if (at >= 0 && at <= 1) others += tone(at, 0.72 - 0.4 * height(levels[j]))
    }
    nearby(others)
    plot.classList.toggle('assigned', !region.radius && !!region.weights[i])
    played(tone(x, 0.34))
    dot(x, 0.34)
    const input = region.radius && region.transpose !== 1 ? 'Input · ' : ''
    plot.text(input + notes.formatKey(note) + ' · ' + freq(pitch.to(cents)))
    drawKeys(base, note)
  })

  drag(
    plot,
    'Tune partial',
    (q) => {
      const i = index(m)
      const value = data(m).offsets[i]
      const key = q.y >= 0.72 && !q.ev.shiftKey
      const grab = Math.abs(position(value) - q.x) * q.w < 7 || q.ev.shiftKey
      return { i, key, start: grab && !key ? value : offset(q.x), base }
    },
    (q, a) => {
      const { dx, fine } = q.travel('x')
      let next = a.start + travel * dx
      if (a.key && !fine) {
        const key = clamp(Math.round(a.base + next / 100), ...keyRange(a.base))
        next = (key - a.base) * 100
      } else if (!fine && Math.abs(next) < 12) next = 0
      if (next !== data(m).offsets[a.i]) put(a.i, next)
    }
  )

  const reset = () => put(index(m), 0)
  plot.ondblclick = reset
  onContext(plot, (_, at) => {
    const i = index(m)
    const key = clamp(Math.round(base + data(m).offsets[i] / 100), ...keyRange(base))
    return openCommands(
      plot,
      'Tune',
      [cmd('Tune to ' + midi(key), () => put(i, (key - base) * 100)), cmd('Reset tuning', reset)],
      at
    )
  })
  return plot
}
