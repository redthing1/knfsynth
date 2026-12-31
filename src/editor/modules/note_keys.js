import { math } from '../../host/wasm/module.js'
import { row, gap, span, short, pressed } from '../fabric/elements.js'
import { keyboard } from '../fabric/keyboard.js'
import { midi } from '../fabric/parameter.js'
import { notes } from '../model/notes.js'
import { drag } from '../workspace/controls.js'
import { live } from '../workspace/live.js'

// The field and the keys edit the same frequency. Keep its fine tuning
// when changing octaves, land on the exact note when playing a key.
export function noteKeys(label, input, hear) {
  const p = input.parameter
  function set(hz) {
    p.set(hz)
    hear()
  }
  const keys = keyboard(0, 12, (i, name, black) => {
    const key = short(
      name,
      black ? '' : name[0],
      (e) => {
        if (!e.detail) set(key.hz)
      },
      'note'
    )
    return key
  })
  const octave = (up) =>
    short(up ? 'Octave up' : 'Octave down', up ? '+12' : '−12', () => set(p.value * (up ? 2 : 0.5)))
  const down = octave(false)
  const up = octave(true)
  const field = row('pair', span('pair-name', label), gap(), down, input, up)
  let previous
  live(keys, () => {
    if (p.value === previous) return
    previous = p.value
    const note = Math.round(notes.pitch(p.value))
    let index = Math.floor(note / 12) * 12
    for (const key of keys.children) {
      key.title = key.ariaLabel = midi(index)
      key.hz = math.hz(index)
      key.disabled = key.hz < p.min || key.hz > p.max
      pressed(key, index === note)
      index++
    }
    down.disabled = p.value / 2 < p.min
    up.disabled = p.value * 2 > p.max
  })
  drag(
    keys,
    '',
    () => p.begin(),
    ({ ev }) => {
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.note')
      if (hit?.parentNode === keys && !hit.disabled) p.set(hit.hz)
    },
    (cancel) => {
      p.end(cancel)
      if (!cancel) hear()
    }
  )
  return [keys, field]
}
