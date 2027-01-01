import { div, span, row, short, pressed, mark } from '../../fabric/elements.js'
import { ms } from '../../fabric/parameter.js'
import { clamp } from '../../model/patch.js'
import { drag } from '../../workspace/controls.js'
import { values } from './state.js'

// Keep the first few milliseconds reachable on the same ruler as a long tail.
const limit = values.Ring.limit
const spanLog = Math.log1p(limit / 10)
const position = (age) => Math.log1p(age / 10) / spanLog
const time = (x) => Math.round(10 * Math.expm1(x * spanLog))
const stops = [0, 100, 1000, limit]

export function decayRuler(view, refresh) {
  const cursor = span('decay-cursor')
  const ticks = stops.map((t) => {
    const tick = span('decay-tick', t === 0 ? '0' : ms(t))
    tick.style.left = position(t) * 100 + '%'
    return tick
  })
  const track = mark(div('decay-track', ticks, cursor), 'Inspect decay at the current frame')
  track.tabIndex = 0
  track.setAttribute('role', 'slider')
  track.setAttribute('aria-valuemin', 0)
  track.setAttribute('aria-valuemax', limit)
  const status = span('decay-time')
  const resume = short('Follow the playing note', 'Live', () => select(null))
  const node = row('decay-ruler', resume, track, status)
  let current = 0

  function show(value) {
    current = value
    const label = ms(value)
    if (status.textContent !== label) status.textContent = label
    cursor.style.left = position(clamp(value, 0, limit)) * 100 + '%'
    track.setAttribute('aria-valuenow', Math.min(limit, Math.round(value)))
    track.setAttribute('aria-valuetext', view.age == null ? 'Live · ' + label : label)
  }

  function select(value) {
    view.age = value
    pressed(resume, view.age == null)
    refresh()
  }

  pressed(resume, view.age == null)
  drag(
    track,
    null,
    () => {
      track.focus({ preventScroll: true })
      return { age: view.age }
    },
    ({ x, w, ev }) => {
      const snap = stops.find((t) => Math.abs(position(t) - x) * w < 5)
      select(!ev.shiftKey && snap != null ? snap : time(x))
    },
    (cancel, start) => {
      if (cancel) select(start.age)
    }
  )

  track.onkeydown = (e) => {
    const delta = e.shiftKey ? 0.002 : 0.02
    const x = position(current)
    const next = { Home: 0, End: 1, ArrowLeft: x - delta, ArrowRight: x + delta }[e.key]
    if (next == null) return
    e.preventDefault()
    e.stopPropagation()
    const value = time(clamp(next))
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    select(value === current ? clamp(value + step, 0, limit) : value)
  }

  return {
    node,
    show,
    get age() {
      return view.age
    }
  }
}

// Pointing in either spectrum identifies the same component in the other
// without moving the selection or retargeting a latched listen.
export function linkPartials(bars, spectrum, count) {
  function link(source, target) {
    const mark = target.handle('', 'partial-guide')
    mark(-1, 0)
    source.addEventListener('pointermove', (e) => {
      const box = source.getBoundingClientRect()
      const i = clamp(Math.floor((count * (e.clientX - box.left)) / box.width), 0, count - 1)
      mark((i + 0.5) / count, 0)
    })
    source.addEventListener('pointerleave', () => mark(-1, 0))
  }
  link(bars, spectrum)
  link(spectrum, bars)
}
