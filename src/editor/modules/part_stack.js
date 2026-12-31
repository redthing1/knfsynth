import { math } from '../../host/wasm/module.js'
import { limits } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { div, label, row, span, mark } from '../fabric/elements.js'
import { get, editor, part, param, partSelection, signal, val } from '../workspace/context.js'
import { choice, drag, source } from '../workspace/controls.js'
import { listenAcross } from '../workspace/listen_path.js'
import { followSelection, tap } from '../workspace/listening.js'
import { live, activePlot } from '../workspace/live.js'
import { read } from '../workspace/readout.js'

const sizes = Array.from({ length: limits.partStack }, (_, i) => ({
  name: i ? i + 1 + ' voices' : 'One voice',
  text: String(i + 1)
}))

function tuning(cents) {
  const compact = Math.abs(cents) >= 100
  const value = Number((compact ? cents / 100 : cents).toFixed(compact ? 2 : 1))
  return (value > 0 ? '+' : '') + value + (compact ? ' st' : ' ct')
}

function lane(_, i) {
  const pitch = span('voice-pitch')
  const dot = span('voice-point')
  const number = span('voice-number', i + 1)
  const element = row('voice-lane', number, span('voice-rail', dot), pitch)
  element.setAttribute('role', 'option')
  return { element, dot, pitch }
}

export function partStack(m) {
  const b = part(m.id)
  const selected = partSelection(b)
  const size = choice(b, 'stack', { group: true, options: sizes })
  const phones = tap(b, 'stack')
  const index = source(get('stackIndex'), 'source', 'Position')
  index.title = 'Stack position · Drag to assign · −1 to +1'
  const value = span('voice-index')
  const controls = div(
    'part-voices',
    row('voice-count', label('Voices'), size),
    row('voice-pick', phones, index, value)
  )
  const rows = sizes.map(lane)
  const map = mark(
    div(
      'part-spread',
      rows.map((r) => r.element)
    ),
    'Spread ↔ · Detune ↕ · M to hear one voice'
  )
  map.setAttribute('role', 'listbox')
  map.tabIndex = 0
  let voices = []
  const current = () => selected.i
  const at = (_, y) => Math.min(voices.length - 1, Math.floor(y * voices.length))

  function select(i) {
    const previous = selected.i
    selected.i = i
    if (i !== previous) rows[previous].element.setAttribute('aria-selected', 'false')
    if (rows[i].element.getAttribute('aria-selected') !== 'true')
      rows[i].element.setAttribute('aria-selected', 'true')
    const position = voices[i].index
    const text = (position > 0 ? '+' : '') + Number(position.toFixed(2))
    if (text !== value.textContent) value.textContent = text
    if (i !== previous) followSelection(b, 'stack')
  }

  // every member has a hit area, even with zero spread and coincident pitches.
  function draw(info) {
    const count = val(b, 'stack')
    const played = (key) => signal(m, key, info?.controls)
    const sounding = info?.timing?.[b.id]?.stack
    const pan = played('pan') + (get(b.pad)?.pan || 0)
    voices = math.partStack(count, played('stackDetune'), played('stackPan'), pan)
    for (const [i, item] of rows.entries()) {
      if (item.element.hidden !== i >= count) item.element.hidden = i >= count
      if (item.element.hidden) continue
      const member = sounding?.length === count && sounding[i]
      const side = member ? member.pan : voices[i].pan
      const pitch = tuning(member ? member.pitch * 100 : played('pitch') * 100 + voices[i].cents)
      if (item.side === side && item.pitch.textContent === pitch) continue
      item.side = side
      item.dot.style.left = (side + 100) / 2 + '%'
      item.pitch.textContent = pitch
      item.element.setAttribute(
        'aria-label',
        'Voice ' + (i + 1) + ' · ' + pitch + ' · Pan ' + Math.round(side)
      )
    }
    if (phones.disabled !== (count === 1)) phones.disabled = count === 1
    select(Math.min(selected.i, count - 1))
  }

  live(map, () => draw())
  activePlot(map, m, draw)
  listenAcross(map, b, 'stack', { at, current, select, order: () => voices.keys() })
  map.onkeydown = (e) => {
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]
    if (!step) return
    e.preventDefault()
    select((current() + step + voices.length) % voices.length)
  }

  drag(
    map,
    'Spread ' + b.name,
    (p) => {
      const i = at(p.x, p.y)
      map.focus({ preventScroll: true })
      select(i)
      const position = voices[i].index || (p.x < 0.5 ? -1 : 1)
      const span = rows[i].dot.parentElement.offsetWidth * Math.abs(position) * 0.5
      return {
        direction: Math.sign(position),
        spread: plotAxis(param(m, 'stackPan'), p.w, Math.max(56, span)),
        pitch: plotAxis(param(m, 'stackDetune'), p.h, 240)
      }
    },
    (q, gesture) => {
      if (val(b, 'stack') === 1) {
        const x = q.dx * q.w
        const y = -q.dy * q.h
        if (Math.max(Math.abs(x), Math.abs(y)) <= 2) return

        // pull a single voice apart from the centre of the axis being dragged.
        const sideways = Math.abs(x) >= Math.abs(y)
        gesture.direction = Math.sign(sideways ? x : y)
        editor.session.update(m, sideways ? 'stackPan' : 'stackDetune', 0)
        editor.session.update(b, 'stack', 2)
        draw()
        select(gesture.direction > 0 ? 1 : 0)
      }
      const { fine } = q.travel()
      gesture.spread(q.dx * gesture.direction, fine)
      gesture.pitch(-q.dy * gesture.direction, fine)
      read(b.name, '±' + param(m, 'stackDetune').format() + ' · ' + param(m, 'stackPan').format())
    }
  )

  return row('module-content part-stack', map, controls)
}
