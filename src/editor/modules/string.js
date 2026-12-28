import { math } from '../../host/wasm/module.js'
import { fields } from '../../knf/patch/catalog.js'
import { div, span } from '../fabric/elements.js'
import { freq, ms } from '../fabric/parameter.js'
import { canvas, svg } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { editor, part, signal, soundingPitch, val } from '../workspace/context.js'
import { drag, plotField } from '../workspace/controls.js'
import { activePlot, live } from '../workspace/live.js'
import { read } from '../workspace/readout.js'

const count = 24
const age = 100
const stops = [8, 6, 5, 4, 3, 2]
const left = 0.025
const width = 1 - 2 * left
const at = (value) => left + (width * value) / 50

function pickLine(m) {
  const g = canvas(
    'Pick position · drag from bridge to centre · Shift for exact placement',
    'pick-line'
  )
  const now = g.handle('Pick', 'node pin')
  const heard = g.handle(null, 'sounding')
  g.trace()('M' + 360 * left + ' 50H' + 360 * (1 - left))
  for (const d of stops) {
    const mark = span('pick-stop', d === 6 || d === 5 ? '' : '1/' + d)
    mark.style.left = at(100 / d) * 100 + '%'
    g.append(mark)
  }
  live(g, () => {
    now(at(val(m, 'position')), 0.5)
    heard(-1, 0)
  })
  activePlot(g, m, (info) => {
    const pos = signal(m, 'position', info?.controls)
    const moving = Math.abs(pos - val(m, 'position')) > 0.05
    heard(moving ? at(pos) : -1, 0.5)
  })
  const set = (q) => {
    const snap = stops.find((d) => Math.abs(at(100 / d) - q.x) * q.w < 5)
    const pos = snap && !q.ev.shiftKey ? 100 / snap : (50 * (q.x - left)) / width
    editor.session.update(m, 'position', pos)
  }
  plotField(g, m, () => 'position')
  drag(g, 'Pick position', set, set)
  return g
}

function column(g, i) {
  const x = ((i + 0.1) * 360) / count
  const width = (0.8 * 360) / count
  const bar = svg('rect', { x, width, class: 'column' })
  const rest = svg('rect', { x, width, class: 'column ring' })
  g.svg.append(bar, rest)
  const show = (n, height) => {
    n.setAttribute('y', 100 - height)
    n.setAttribute('height', height)
  }
  return ({ decay, level }) => {
    const h = 96 * clamp(level)
    show(bar, h)
    show(rest, h * math.retention(age, decay))
  }
}

function spectrum(m) {
  const g = canvas(
    'Pickup response · bright after ' + ms(age) + ' · drag right for Ring, down for Damp',
    'string-modes'
  )
  const bars = Array.from({ length: count }, (_, i) => column(g, i))
  const model = {}
  let key, rate, modes, hover
  function label() {
    if (!modes) return
    const mode = modes[hover ?? 0]
    if (!mode.frequency) return g.text('')
    const text = freq(mode.frequency) + ' · ' + ms(mode.decay)
    g.text(
      hover == null
        ? text
        : 'H' + (hover + 1) + ' · ' + text + ' · ' + Math.round(100 * mode.level) + '%'
    )
  }

  function paint(info) {
    const pitch = soundingPitch(part(m.id), info)
    const sampleRate = editor.audio.sampleRate || 48000
    let changed = pitch !== key || sampleRate !== rate
    for (const k of fields.string) {
      const value = signal(m, k, info?.controls)
      if (value !== model[k]) changed = true
      model[k] = value
    }
    if (!changed) return
    rate = sampleRate
    key = pitch
    modes = math.stringModes(model, key, rate, count)
    bars.forEach((draw, i) => draw(modes[i]))
    label()
  }
  g.addEventListener('pointermove', (e) => {
    const r = g.getBoundingClientRect()
    hover = clamp(Math.floor(((e.clientX - r.x) * count) / r.width), 0, count - 1)
    label()
  })
  g.addEventListener('pointerleave', () => {
    hover = null
    label()
  })
  drag(
    g,
    'Ring and damp',
    () => ({ decay: val(m, 'decay'), damp: val(m, 'damp') }),
    (q, from) => {
      const scale = q.ev.shiftKey ? 0.1 : 1
      editor.session.update(m, 'decay', from.decay * 2 ** (4 * q.dx * scale))
      editor.session.update(m, 'damp', from.damp + q.dy * 100 * scale)
      read('Ring · Damp', ms(val(m, 'decay')) + ' · ' + Math.round(val(m, 'damp')) + '%')
    },
    () => read()
  )
  activePlot(g, m, paint)
  return live(g, () => paint())
}

export function stringBody(m) {
  return div('string-response', spectrum(m), pickLine(m))
}
