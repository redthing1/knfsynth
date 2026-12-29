import { math } from '../../host/wasm/module.js'
import { defs, fields } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { div, span } from '../fabric/elements.js'
import { freq, ms } from '../fabric/parameter.js'
import { canvas, svg } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { editor, param, part, signal, soundingPitch, val } from '../workspace/context.js'
import { drag, plotField } from '../workspace/controls.js'
import { activePlot, live } from '../workspace/live.js'
import { read, showParam } from '../workspace/readout.js'

const count = 24
const age = 100
const stops = defs.string.position.detents
const left = 0.025
const width = 1 - 2 * left
const at = (value) => left + (width * value) / 50

function pickLine(m) {
  const g = canvas('Drag to move the pick', 'pick-line')
  const now = g.handle('Pick', 'node pin')
  const heard = g.handle(null, 'sounding')
  g.trace()('M' + 360 * left + ' 50H' + 360 * (1 - left))
  for (const position of stops) {
    const d = Math.round(100 / position)
    const mark = span('pick-stop', d === 6 || d === 5 ? '' : '1/' + d)
    mark.style.left = at(position) * 100 + '%'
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
  const pick = param(m, 'position')
  plotField(g, m, () => 'position')
  drag(
    g,
    'Pick position',
    ({ x, w, ev }) => {
      const distance = (pos) => Math.abs(at(pos) - x) * w
      const grab = ev.shiftKey || distance(pick.value) <= 6
      const snap = stops.find((pos) => distance(pos) < 5)
      const move = plotAxis(pick, w, w * (at(pick.max) - at(pick.min)))
      let place = !grab
      return (q) => {
        if (place) {
          pick.set(snap ?? (50 * (x - left)) / width)
          place = false
        }
        move(q.dx, q.travel('x').fine)
        showParam(pick)
      }
    },
    (point, move) => move(point),
    () => read()
  )
  return g
}

// keep the horizontal scale fixed to the root. stretching a string
// moves each overtone past its harmonic, even while the note glides.
const centre = (ratio) => ((ratio - 0.5) * 360) / count
function column(g) {
  const width = (0.76 * 360) / count
  const bar = svg('rect', { width, class: 'column' })
  const rest = svg('rect', { width, class: 'column ring' })
  const group = svg('g')
  group.append(bar, rest)
  g.svg.append(group)
  const show = (n, height) => {
    n.setAttribute('y', 100 - height)
    n.setAttribute('height', height)
  }
  function draw({ decay, level }, ratio) {
    group.setAttribute('transform', 'translate(' + (centre(ratio) - width / 2) + ' 0)')
    const h = 96 * clamp(level)
    show(bar, h)
    show(rest, h * math.retention(age, decay))
  }
  return { group, draw }
}

function readout(g) {
  const labels = Array.from({ length: 5 }, () => span(''))
  const line = span('legend', labels)
  line.title = 'Ring ↔'
  g.append(line)
  const guide = g.trace('base-line')
  const write = (...values) => {
    labels.forEach((label, i) => {
      const text = values[i] || ''
      if (label.textContent !== text) label.textContent = text
    })
  }
  function show(mode, index, ratio) {
    if (!mode?.frequency) {
      guide('')
      return write()
    }
    const pitch = freq(mode.frequency)
    const ring = ms(mode.decay)
    if (index == null) {
      guide('')
      return write(pitch, ring)
    }

    const n = index + 1
    const offset = Math.round(1200 * Math.log2(ratio / n))
    const shift = offset ? (offset > 0 ? '+' : '') + offset + '¢' : ''
    const x = centre(n)
    guide(shift ? 'M' + x + ' 0V100' : '')
    write('#' + n, pitch, shift, ring, Math.round(100 * mode.level) + '%')
  }
  return { line, show }
}

function shape(m, { w, h }) {
  const stiffness = param(m, 'stiffness')
  const damp = param(m, 'damp')
  const bend = plotAxis(stiffness, w, Math.max(128, w * 0.4))
  const fade = plotAxis(damp, h, Math.max(84, h))
  return (q) => {
    bend(q.dx, q.ev.shiftKey)
    fade(q.dy, q.ev.shiftKey)
    read('Stiffness ' + stiffness.format(), 'Damp ' + damp.format())
  }
}

function spectrum(m) {
  const g = canvas('Stiffness ↔ · Damp ↕', 'string-modes')
  const bars = Array.from({ length: count }, () => column(g))
  const legend = readout(g)
  const model = {}
  let key,
    rate,
    modes,
    ratios,
    hover,
    playing = false

  function nearest(x) {
    const target = x * count + 0.5
    let result,
      gap = 1
    ratios?.forEach((ratio, i) => {
      const d = Math.abs(ratio - target)
      if (ratio > 0 && ratio <= count + 0.5 && d < gap) {
        result = i
        gap = d
      }
    })
    return result
  }

  function inspect(i) {
    if (hover !== i) {
      if (hover != null) bars[hover].group.classList.remove('inspect')
      hover = i
      if (hover != null) bars[hover].group.classList.add('inspect')
    }
    if (modes) legend.show(modes[i ?? 0], i, ratios[i])
  }

  function paint(info) {
    playing = !!info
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
    const root = modes[0].frequency
    ratios = modes.map(({ frequency }) => (root ? frequency / root : 0))
    bars.forEach(({ draw }, i) => draw(modes[i], ratios[i]))
    inspect(hover)
  }

  g.addEventListener('pointermove', (e) => {
    if (g.hasPointerCapture(e.pointerId)) return
    const r = g.getBoundingClientRect()
    inspect(e.target === legend.line ? null : nearest((e.clientX - r.x) / r.width))
  })
  g.addEventListener('pointerleave', () => inspect(null))

  plotField(g, m, (q) => (q.h * (1 - q.y) < legend.line.offsetHeight ? 'decay' : 'stiffness'))
  drag(
    g,
    'Shape string',
    (q) => {
      if (q.ev.target !== legend.line) {
        inspect(nearest(q.x))
        return shape(m, q)
      }
      inspect(null)
      const ring = param(m, 'decay')
      const move = plotAxis(ring, q.w)
      return (point) => {
        move(point.dx, point.travel('x').fine)
        showParam(ring)
      }
    },
    (point, move) => move(point),
    () => read()
  )
  activePlot(g, m, paint)
  return live(g, () => {
    if (!playing) paint()
  })
}

export function stringBody(m) {
  return div('string-response', spectrum(m), pickLine(m))
}
