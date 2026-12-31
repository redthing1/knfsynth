import { shapes } from '../../knf/patch/catalog.js'
import { div, span, cmd } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { freq, midi } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { notes } from '../model/notes.js'
import { clamp } from '../model/patch.js'
import { hearPitch } from '../workspace/audition.js'
import { editor, val } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { live } from '../workspace/live.js'

// Centre on the unbent tone. Drag above the keys for continuous tuning,
// or play the nearest note below. A moving pitch never shifts the drag.
export function pitchRuler(m, { label, range, key, index, measure }) {
  const plot = canvas('Drag to tune · Tap a note · M to listen', 'pitch-ruler')
  const split = 0.62
  const nearby = plot.trace('pitch-neighbours')
  const played = plot.trace()
  const dot = plot.handle('Tune')
  const travel = 2 * (range + 100)
  const position = (cents) => 0.5 + cents / travel
  const keyRange = (base) => [Math.ceil(base - range / 100), Math.floor(base + range / 100)]
  const offsets = () => val(m, shapes[m.kind].key)[key]
  const put = (i, v) =>
    editor.session.reshape(m, (drawing) => {
      drawing[key][i] = clamp(v, -range, range)
    })

  function keyStrip(plot) {
    const row = div('pitch-keys')
    row.style.top = 100 * split + '%'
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
  const drawKeys = keyStrip(plot)
  let base
  live(plot, () => {
    const i = index()
    const { tones, prefix = '', assigned = false } = measure(i)
    const cents = offsets()[i]
    const hz = tones[i].frequency
    const x = position(cents)
    // Keep an exact octave key even when cents were obtained by division.
    base = Number((notes.pitch(hz) - cents / 100).toFixed(7))
    const note = base + cents / 100
    const tone = (x, y) => plotPoint(x, split, true) + plotPoint(x, y, false)
    let others = ''
    for (const [j, row] of tones.entries()) {
      if (j === i || !row.height) continue
      const at = position(100 * (notes.pitch(row.frequency) - base))
      if (at >= 0 && at <= 1) others += tone(at, split - 0.39 * row.height)
    }
    nearby(others)
    plot.classList.toggle('assigned', assigned)
    played(tone(x, 0.3))
    dot(x, 0.3)
    plot.text(prefix + notes.formatKey(note) + ' · ' + freq(hz))
    drawKeys(base, note)
  })

  drag(
    plot,
    label,
    (q) => {
      const i = index()
      const value = offsets()[i]
      const key = q.y >= split && !q.ev.shiftKey
      const grab = Math.abs(position(value) - q.x) * q.w < 7 || q.ev.shiftKey
      return { i, key, start: grab && !key ? value : (q.x - 0.5) * travel, base }
    },
    (q, a) => {
      if (!a.key && Math.abs(q.dx * q.w) < 2 && !a.moved) return
      a.moved = true
      const { dx, fine } = q.travel('x')
      let next = a.start + travel * dx
      if (a.key && !fine) {
        const key = clamp(Math.round(a.base + next / 100), ...keyRange(a.base))
        next = (key - a.base) * 100
      } else if (!fine && Math.abs(next) < 12) next = 0
      if (Math.abs(next - offsets()[a.i]) > 1e-7) put(a.i, next)
    },
    (cancel, a) => {
      if (!cancel && a.key && a.moved) hearPitch(m)
    }
  )
  const reset = () => put(index(), 0)
  const handle = { reset }
  resetGesture(plot, (e) => {
    const box = plot.getBoundingClientRect()
    if (e.clientY < box.top + split * box.height) return handle
  })
  onContext(plot, (_, at) => {
    const i = index()
    const key = clamp(Math.round(base + offsets()[i] / 100), ...keyRange(base))
    return openCommands(
      plot,
      'Tune',
      [cmd('Tune to ' + midi(key), () => put(i, (key - base) * 100)), cmd('Reset tuning', reset)],
      at
    )
  })
  return plot
}
