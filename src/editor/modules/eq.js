import { math } from '../../host/wasm/module.js'
import { defs, effectTaps, eqBands, fields } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { div, el, pressed, row, span } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { freq } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { editor, param, signal } from '../workspace/context.js'
import { choice, drag, knob, plotField } from '../workspace/controls.js'
import { activePlot, live, refresh } from '../workspace/live.js'
import { followMonitor, tap } from '../workspace/listening.js'
import { showParam } from '../workspace/readout.js'
import { frequencyGrid, probe, responseLine } from './filter/curve.js'
import { filterHandles } from './filter/handles.js'

const taps = effectTaps.eq.slice(1)
const limit = defs.eq[eqBands[0].gain].max
const centre = 0.41

// Keep the gain scale fixed as bands cross. Overlapping boosts or cuts
// outside one band's range get the last bit of space at the edges.
function height(level) {
  const relative = (20 * Math.log10(level)) / limit
  const over = Math.max(0, Math.abs(relative) - 1)
  return (
    0.5 - Math.sign(relative) * (over ? 0.49 - 0.08 / (1 + 5 * over) : centre * Math.abs(relative))
  )
}

function graph(m, bands, current, select, reading) {
  const plot = canvas('Frequency ↔ · Gain ↕', 'eq-curve')
  plot.trace('base-line')('M0 50H360')
  const region = plot.trace('shade')
  const total = plot.trace()
  const inspect = probe(plot, null, height)
  for (const b of bands) {
    const point = el('button', 'node filter-point', b.index + 1)
    point.type = 'button'
    point.setAttribute('aria-label', 'Edit ' + m.name + ' · ' + b.label)
    point.addEventListener('click', () => select(b.index))
    b.handle = plot.handle(b.label, point)
    b.actual = plot.handle('', 'node played')
  }
  const handles = filterHandles(plot, bands, (b) => ({
    x: b.freq.fraction(),
    y: 0.5 - (centre * b.gain.value) / limit
  }))
  const model = { kind: m.kind }
  let last, rate

  function draw(info) {
    const band = current()
    const hz = editor.audio?.sampleRate || 48000
    let changed = hz !== rate || last !== band
    for (const k of fields.eq) {
      const value = signal(m, k, info?.controls)
      if (model[k] !== value) changed = true
      model[k] = value
    }
    if (!changed) return
    rate = hz
    last = band
    const tunings = bands.map(({ keys }) => ({ cutoff: Math.min(0.48 * rate, model[keys.freq]) }))
    const grid = frequencyGrid(band.freq, tunings, rate, 156)
    const combined = math.eqCurve(model, grid.hz, rate)
    const detail = math.eqCurve(model, grid.hz, rate, band.index + 1)
    const path = responseLine(grid, detail, height)
    region(path + 'V50H0Z')
    total(responseLine(grid, combined, height))
    inspect(grid, combined)
    for (const b of bands) {
      const frequency = model[b.keys.freq]
      const gain = (model[b.keys.gain] * model.depth) / 100
      b.actual(b.freq.fraction(frequency), 0.5 - (centre * gain) / limit)
      b.actual.element.hidden = frequency === b.freq.value && gain === b.gain.value
      if (b === band)
        reading.textContent = freq(frequency) + ' · ' + (gain > 0 ? '+' : '') + b.gain.format(gain)
    }
  }
  live(plot, () => {
    handles.position()
    for (const band of bands) {
      const point = band.handle.element
      point.classList.toggle('selected', band === current())
      pressed(point, band === current())
    }
    draw(editor.audio?.info)
  })
  activePlot(plot, m, draw)

  const closest = (q) => handles.closest(current(), q)
  plotField(plot, m, (q) => closest(q).keys.gain)
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return drag(
    plot,
    'Move EQ band',
    (q) => {
      const b = closest(q)
      select(b.index)
      const tune = plotAxis(b.freq, q.w)
      const boost = plotAxis(b.gain, q.h, q.h * 2 * centre)
      return (point) => {
        const { fine } = point.travel()
        tune(point.dx, fine)
        boost(-point.dy, fine)
        showParam(Math.abs(point.dx * q.w) > Math.abs(point.dy * q.h) ? b.freq : b.gain)
      }
    },
    (q, move) => move(q),
    () => handles.position()
  )
}

export function selectedBand(m) {
  const selected = editor.view.together?.pages?.get(m.id) ?? editor.view.pages.get(m.id)
  return eqBands.find((b) => b.freq === selected) || eqBands[1]
}

export function mountEQ(m, card) {
  const state = (editor.view.together || editor.view).pages
  const bands = eqBands.map((keys, index) => ({
    index,
    keys,
    label: 'Band ' + (index + 1),
    freq: param(m, keys.freq),
    gain: param(m, keys.gain),
    shape: choice(m, keys.shape, { arrows: false }),
    solo: tap(m, taps[index]),
    dials: [knob(m, keys.freq, 'Freq'), knob(m, keys.gain, 'Gain'), knob(m, keys.width, 'Width')]
  }))
  let current = bands[eqBands.indexOf(selectedBand(m))]
  function select(index) {
    current = bands[index]
    state.set(m.id, current.keys.freq)
    for (const b of bands) {
      for (const node of [b.shape, b.solo, ...b.dials]) node.hidden = b !== current
    }
    followMonitor(m, taps, taps[index])
    refresh()
  }
  const reading = span('eq-reading')
  const plot = graph(m, bands, () => current, select, reading)
  for (const band of bands) band.solo.append(span('', band.label))
  const tools = row(
    'eq-band',
    bands.flatMap((b) => [b.solo, b.shape]),
    reading
  )
  const bottom = row(
    'rotaries',
    bands.flatMap((b) => b.dials),
    knob(m, 'depth')
  )
  card.append(row('module-content', div('display', plot, tools)), bottom)
  card.showField = (key) => {
    const band = bands.find((b) => Object.values(b.keys).includes(key))
    if (band) select(band.index)
  }
  select(current.index)
  return card
}
