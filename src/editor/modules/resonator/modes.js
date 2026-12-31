import { limits, strikeMaps } from '../../../knf/patch/catalog.js'
import { menu } from '../../fabric/controls.js'
import { cmd, row, span } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { freq, ms } from '../../fabric/parameter.js'
import { canvas, svg } from '../../fabric/plot.js'
import { drawingButton, drawingCommand } from '../../library/browser.js'
import { clamp } from '../../model/patch.js'
import { notes } from '../../model/notes.js'
import {
  axes,
  barTuning,
  copyRing,
  modeUnits,
  pasteRing,
  strikeName
} from '../../model/resonator.js'
import { fromResonator } from '../../workspace/capture.js'
import { hearPitch } from '../../workspace/audition.js'
import { editor, val } from '../../workspace/context.js'
import { choice, segments } from '../../workspace/controls.js'
import { tap } from '../../workspace/listening.js'
import { activePlot, live, refresh } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { barTop as y, drawBars, drawingNumber, tuningScale } from '../drawing.js'
import { pitchRuler } from '../pitch.js'
import { ringItems, ringLabel } from '../ring.js'
import { barNames } from './bars.js'
import { modePicker } from './selection.js'
import { barActions, barPlayer, measure, tunings } from './tuning.js'

const count = limits.modes
const bottom = Math.log2(limits.modeShorten)
const octaves = bottom + Math.log2(limits.modeLengthen)
const values = {
  Level: {
    min: 0,
    max: 100,
    unit: '%',
    home: 100,
    digits: 1,
    get: (data, i) => data.levels[i] * 100,
    set: (data, i, v) => (data.levels[i] = v / 100),
    position: (v) => Math.sqrt(v / 100),
    value: (h) => 100 * h * h
  },
  Tune: {
    ...tuningScale(limits.modeCents),
    get: (data, i) => data.cents[i],
    set: (data, i, v) => (data.cents[i] = v)
  },
  Ring: {
    min: 100 / limits.modeShorten,
    max: 100 * limits.modeLengthen,
    log: true,
    unit: '%',
    home: 100,
    digits: 1,
    get: (data, i) => data.lengths[i] * 100,
    set: (data, i, v) => (data.lengths[i] = v / 100),
    position: (v) => clamp((Math.log2(v / 100) + bottom) / octaves),
    value: (h) => 100 * 2 ** (h * octaves - bottom)
  }
}

function indicator(m) {
  const pitch = span('pitch')
  const length = span('length')
  const scale = menu('Tune row', () => tunings(m), 'Scale', 'key', 'down')
  scale.hidden = true
  const meter = span('mode-detail', pitch, length, scale)
  return {
    meter,
    show(axis, ring, bars) {
      if (scale.hidden === bars) {
        scale.hidden = !bars
        length.hidden = bars
      }
      const hz = freq(ring.frequency)
      const time = ms(ring.duration)
      meter.classList.toggle('duration', axis !== 'Level')
      meter.classList.toggle('tuning', axis === 'Tune')
      if (pitch.textContent !== hz) pitch.textContent = hz
      if (length.textContent !== time) length.textContent = time
    }
  }
}

function toolbar(m, v, index, description, ring) {
  const edit = span('mode-amount')
  function amount() {
    const field = values[v.mode]
    edit.replaceChildren(
      drawingNumber(
        m,
        {
          name: 'Mode ' + v.mode,
          notes: v.mode === 'Tune' ? notes : undefined,
          ...field,
          alternate: () => modeUnits(v.mode, val(m, 'modes'), v.i, ring(v.i))
        },
        () => field.get(val(m, 'modes'), v.i),
        (shape, value) => field.set(shape, v.i, value)
      )
    )
  }
  const sections = segments('Edit resonances', axes, v.mode, (name) => {
    v.mode = name
    refresh()
  })
  let current
  live(sections, () => {
    if (current === v.mode) return
    current = v.mode
    sections.parameter.set(axes.indexOf(current), true)
    amount()
  })
  return row(
    'mode-controls',
    drawingButton(m),
    choice(m, 'mode', { arrows: false }),
    sections,
    description,
    index,
    edit,
    tap(m, 'mode')
  )
}

function context(m, plot, v, choose) {
  onContext(plot, (_, point) => {
    const rect = plot.getBoundingClientRect()
    if (point) choose(clamp(Math.floor((count * (point.x - rect.left)) / rect.width), 0, count - 1))
    const { rows, model } = measure(m)
    const label = 'Mode ' + (v.i + 1)
    const field = values[v.mode]
    const reset = (name, change) => cmd(name, () => editor.session.reshape(m, change))
    return openCommands(
      plot,
      label,
      [
        ...ringItems(m, v.i, {
          read: (j) => copyRing(model.modes, rows, j),
          place: (ring) => pasteRing(model.modes, rows, v.i, ring),
          choose
        }),
        ...(v.mode === 'Tune' && strikeName(model) === strikeMaps.bars
          ? barActions(m, plot, point)
          : []),
        reset('Reset ' + label + ' · ' + v.mode, (x) => field.set(x, v.i, field.home)),
        reset('Reset all · ' + v.mode, (x) => {
          for (let i = 0; i < count; ++i) field.set(x, i, field.home)
        }),
        drawingCommand(m),
        ...fromResonator(m)
      ],
      point
    )
  })
}

export function resonator(m) {
  const data = () => val(m, 'modes')
  const plot = canvas('Drag to draw · Shift for one mode · M to listen', 'mode-bars')
  const { view: v, choose, index, listen } = modePicker(m, plot)
  const legend = indicator(m)
  const width = 360 / count
  const band = svg('rect', { width, height: 100, class: 'mode-focus' })
  plot.svg.append(band)
  const bars = Array.from({ length: count }, (_, i) => {
    const x = (i + 0.1) * width
    const bar = svg('rect', { x, width: width * 0.8, class: 'column' })
    const mark = svg('path', { class: 'bar-end', d: 'M' + x + ' 0h' + width * 0.8 })
    plot.svg.append(bar, mark)
    return { bar, mark }
  })
  const baseline = plot.trace('base-line')
  const names = barNames(plot)
  const play = barPlayer(m, () => v.i)
  let measured, tuning

  function paint(info) {
    measured = measure(m, info)
    const pitched = v.mode === 'Tune' && strikeName(measured.model) === strikeMaps.bars
    legend.show(v.mode, measured.rows[v.i], pitched)
    if (info && v.mode === 'Tune') return
    const shape = data()
    const field = values[v.mode]
    if (!info) {
      tuning = pitched ? barTuning(shape, measured.rows) : null
      plot.classList.toggle('tuned', !!tuning)
      if (tuning) names(measured.rows, v.i)
      band.setAttribute('x', v.i * width)
      const neutral = y(field.position(field.home))
      baseline(v.mode === 'Level' || tuning ? '' : 'M0 ' + neutral + 'h360')
    }
    const floor = v.mode === 'Tune' && !tuning ? 50 : 98
    for (const [i, { bar, mark }] of bars.entries()) {
      const value = field.get(shape, i)
      const pos = y(tuning ? tuning.position(value, i) : field.position(value))
      if (!info) {
        bar.setAttribute('y', Math.min(floor, pos))
        bar.setAttribute('height', Math.max(1, Math.abs(pos - floor)))
        bar.classList.toggle('upper', i === v.i)
      }
      const ring = measured.rows[i]
      let point = pos
      if (v.mode === 'Level') point = y(field.position(ring.level * 100))
      if (v.mode === 'Ring') point = y(field.position((100 * ring.duration) / measured.decay))
      const offset = 'translate(0 ' + point.toFixed(3) + ')'
      if (mark.getAttribute('transform') !== offset) mark.setAttribute('transform', offset)
    }
  }
  const ring = (i) => (measured || measure(m)).rows[i]
  live(plot, () => {
    ruler.hidden = v.mode !== 'Tune'
    paint(null)
  })
  activePlot(plot, m, paint)
  drawBars(m, plot, {
    label: 'Shape resonances',
    count,
    select: choose,
    tap: () => tuning && play(),
    inspect(i) {
      const r = ring(i)
      if (tuning) read('Bar ' + (i + 1), notes.format(r.frequency), ms(r.duration))
      else read('Mode ' + (i + 1), ringLabel(r))
    },
    brush: (i) => ({ ...values[v.mode], ...tuning, initial: values[v.mode].get(data(), i) })
  })
  context(m, plot, v, choose)
  const ruler = pitchRuler(m, {
    label: 'Tune mode',
    play: () => (tuning ? play() : hearPitch(m)),
    range: values.Tune.max,
    key: 'cents',
    index: () => v.i,
    measure() {
      const { rows, model } = measure(m)
      const bank = strikeName(model) === strikeMaps.bars
      return {
        tones: rows.map((r, i) => ({
          frequency: r.frequency,
          height: Math.sqrt(clamp(bank ? model.modes.levels[i] : r.level))
        }))
      }
    }
  })
  listen(ruler)
  return [plot, ruler, toolbar(m, v, index, legend.meter, ring)]
}
