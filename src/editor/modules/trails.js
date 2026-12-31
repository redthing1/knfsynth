import { math } from '../../host/wasm/module.js'
import { trailBands, trailSteps } from '../../knf/patch/catalog.js'
import { div, span } from '../fabric/elements.js'
import { plotColumn } from '../fabric/controls.js'
import { canvas } from '../fabric/plot.js'
import { fmt, freq, ms } from '../fabric/parameter.js'
import { outletMeter } from '../model/levels.js'
import { clamp } from '../model/patch.js'
import { columnAt, stroke } from '../model/stroke.js'
import { editor, param, signal, tempo, val } from '../workspace/context.js'
import { drag, plotField } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'
import { showParam } from '../workspace/readout.js'

const keys = trailBands.map((b) => b.key)
const off = -1
const level = (y) => (1 - y) * trailSteps
const row = (v) => (v < 0 ? 0 : clamp(Math.ceil(v - 1e-10), 1, trailSteps))
const mid = (step) => (1 - (step - 0.5) / trailSteps) * 100

export function trails(m) {
  const plot = canvas('Draw echo steps · Tap a mark to clear', 'trail-grid')
  const axis = div('trail-scale')
  for (const step of [1, trailSteps / 2, trailSteps]) {
    const tick = span('', step)
    tick.style.top = mid(step) + '%'
    axis.append(tick)
  }
  const levels = plot.trace('trail-levels')
  const lines = plot.trace('trail-stems')
  const marks = plot.trace('trail-marks')
  const moved = plot.trace('trail-marks live-steps')
  const columns = div('trail-bands')
  plot.append(columns)
  const notes = div('trail-notes')
  const reading = span('trail-reading')
  const body = div('trail-panel', axis, plot, notes, reading)
  const index = (x) => columnAt(x, bands)
  let bands, clock, edges, watched, rate, held
  const meter = outletMeter(m, keys.length)
  function labels() {
    bands = edges.findIndex((v) => v === rate / 2)
    plot.style.setProperty('--grid-x', 100 / bands + '%')
    plot.style.setProperty('--grid-y', 100 / trailSteps + '%')
    notes.replaceChildren()
    columns.replaceChildren()
    for (let i = 0; i < bands; ++i) {
      const column = plotColumn(param(m, keys[i]))
      column.dataset.listen = m.id
      column.dataset.band = trailBands[i].name.toLowerCase()
      column.addEventListener('focus', () => inspect(i))
      column.addEventListener('blur', () => inspect())
      columns.append(column)
      const hz = Math.sqrt(edges[i] * edges[i + 1])
      const name =
        i === 0
          ? 'Bass'
          : i === bands - 1
            ? 'Air'
            : hz < 1000
              ? Math.round(hz)
              : fmt(hz / 1000, 1) + 'k'
      notes.append(span('', name))
    }
  }
  function inspect(i) {
    watched = i
    reading.hidden = i == null
    notes.hidden = i != null
    if (i == null) return
    const step = val(m, keys[i])
    const band =
      i === 0
        ? 'Below ' + freq(edges[1])
        : i === bands - 1
          ? 'Above ' + freq(edges[i])
          : freq(edges[i]) + ' – ' + freq(edges[i + 1])
    const time = step ? 'Step ' + step + ' · ' + ms(step * clock) : 'Off'
    const text = band + ' · ' + time
    if (reading.textContent !== text) reading.textContent = text
  }
  function paint(info) {
    const sr = editor.audio?.sampleRate || 48000
    const bpm = tempo()
    const time = signal(m, 'time', info?.controls)
    const sync = signal(m, 'sync', info?.controls)
    const loop = info?.frozen?.[m.id]?.[0]
    if (
      rate !== sr ||
      !held ||
      held.time !== time ||
      held.sync !== sync ||
      held.bpm !== bpm ||
      held.loop !== loop
    ) {
      const grid = math.trails({ time, sync }, sr, bpm)
      clock = (1000 * (loop ? loop / trailSteps : grid.spacing)) / sr
      held = { time, sync, loop, bpm }
      if (sr !== rate) {
        rate = sr
        edges = grid.edges
        labels()
      }
    }
    const w = 360 / bands
    const peaks = meter(info)
    let stems = '',
      steps = '',
      play = '',
      power = ''
    for (let i = 0; i < bands; ++i) {
      const step = val(m, keys[i])
      const at = Math.round(signal(m, keys[i], info?.controls))
      const x = (i + 0.5) * w
      const mark = (y) => 'M' + (x - w * 0.31) + ' ' + mid(y) + 'h' + w * 0.62
      if (step) {
        stems += 'M' + x + ' 100V' + mid(step)
        steps += mark(step)
      }
      if (at && at !== step) play += mark(at)
      const level = Math.round(peaks[i])
      if (level) power += 'M' + (x - w * 0.4) + ' 100v-' + level + 'h' + w * 0.8 + 'V100Z'
    }
    levels(power)
    lines(stems)
    marks(steps)
    moved(play)
    inspect(watched)
  }
  live(plot, () => paint())
  motion(plot, paint)
  plot.addEventListener('pointermove', (e) => {
    if (e.buttons || e.pointerType === 'touch') return
    const box = plot.getBoundingClientRect()
    inspect(index((e.clientX - box.left) / box.width))
  })
  plot.addEventListener('pointerleave', () => inspect())
  plotField(plot, m, ({ x }) => keys[index(x)])
  drag(
    plot,
    'Draw echoes',
    (start) => ({ start, write: stroke(editor.session, m, keys.slice(0, bands), row) }),
    (q, edit) => {
      const i = index(q.x)
      if (!edit.drawing) {
        if (Math.hypot(q.dx * q.w, q.dy * q.h) < 4) {
          if (q.ev.type !== 'pointerup') return
          const step = row(level(q.y))
          edit.write(q.x, val(m, keys[i]) === step ? off : step)
        } else {
          edit.drawing = true
          edit.write(edit.start.x, level(edit.start.y))
        }
      }
      if (edit.drawing)
        edit.write(q.x, q.ev.clientY > plot.getBoundingClientRect().bottom ? off : level(q.y))
      inspect(i)
      showParam(param(m, keys[i]))
    },
    () => inspect()
  )
  return body
}
