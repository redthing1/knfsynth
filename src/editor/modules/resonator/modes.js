import { math } from '../../../host/wasm/module.js'
import { limits, fields } from '../../../knf/patch/catalog.js'
import { cmd, row, span } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { freq, ms } from '../../fabric/parameter.js'
import { canvas, svg } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { notes } from '../../model/notes.js'
import { axes, copyRing, modeUnits, pasteRing } from '../../model/resonator.js'
import { drawingChoice, listenAlone } from '../../model/choices.js'
import { audibleItem, audition } from '../../workspace/audition.js'
import { fromResonator } from '../../workspace/capture.js'
import { clipboard, editor, part, signal, val, soundingPitch } from '../../workspace/context.js'
import { choice, segments } from '../../workspace/controls.js'
import { tap } from '../../workspace/listening.js'
import { activePlot, live, refresh } from '../../workspace/live.js'
import { say } from '../../workspace/messages.js'
import { read } from '../../workspace/readout.js'
import { drawBars, drawingNumber, tuningScale } from '../drawing.js'
import { pitchRuler } from '../pitch.js'
import { modePicker } from './selection.js'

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

export function measure(m, info, pair = false, strikeMap) {
  const model = { modes: val(m, 'modes') }
  for (const k of fields.body) model[k] = signal(m, k, info?.controls)
  if (strikeMap != null) model.strikeMap = strikeMap
  const key = soundingPitch(part(m.id), info)
  const rows = math.resonances(model, key)
  const other = pair ? math.resonances(model, key, true) : null
  return { rows, other, decay: model.decay, model }
}

function details(ring) {
  return freq(ring.frequency) + ' · ' + ms(ring.duration)
}

function indicator() {
  const pitch = span('pitch')
  const length = span('length')
  const meter = span('mode-detail', pitch, length)
  return {
    meter,
    show(axis, ring) {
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
  amount()
  const sections = segments('Edit resonances', axes, v.mode, (name) => {
    v.mode = name
    amount()
    refresh()
  })
  return row(
    'mode-controls',
    choice(m, 'mode', { arrows: false }),
    sections,
    description,
    index,
    edit,
    tap(m, 'mode')
  )
}

function ringItems(m, i, choose) {
  const { rows, model } = measure(m)
  const here = copyRing(model.modes, rows, i)
  const items = []
  if (here.level) {
    const copy = cmd('Copy ring', () => {
      clipboard.ring = here
      say(freq(here.frequency) + ' copied')
    })
    copy.hint = details(here)
    copy.tool = audition(
      () => ({ ...listenAlone(editor.session, m, {}), band: 'mode', index: i }),
      (e) => say(e.message),
      'Hear ring alone'
    ).button
    items.push(copy)
  }
  const ring = clipboard.ring
  if (
    !ring ||
    (ring.frequency === here.frequency &&
      ring.duration === here.duration &&
      ring.level === here.level)
  )
    return items
  const fit = pasteRing(model.modes, rows, i, ring)
  if (!fit) {
    const item = cmd('Paste ring', () => say('No mode fits ' + details(ring)))
    item.hint = 'Out of range'
    items.push(item)
  } else {
    const title = fit.i === i ? 'Paste ring' : 'Paste on #' + (fit.i + 1)
    const make = () => drawingChoice(editor.session, m, title, { modes: fit.modes }).choice
    const item = audibleItem(title, make, () => choose(fit.i))
    item.hint = details(ring)
    items.push(item)
  }
  return items
}

function context(m, plot, v, choose) {
  onContext(plot, (_, point) => {
    const rect = plot.getBoundingClientRect()
    if (point) choose(clamp(Math.floor((count * (point.x - rect.left)) / rect.width), 0, count - 1))
    const label = 'Mode ' + (v.i + 1)
    const field = values[v.mode]
    const reset = (name, change) => cmd(name, () => editor.session.reshape(m, change))
    return openCommands(
      plot,
      label,
      [
        ...ringItems(m, v.i, choose),
        reset('Reset ' + label + ' · ' + v.mode, (x) => field.set(x, v.i, field.home)),
        reset('Reset all · ' + v.mode, (x) => {
          for (let i = 0; i < count; ++i) field.set(x, i, field.home)
        }),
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
  const legend = indicator()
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
  const y = (h) => 98 - 96 * h
  let measured

  function paint(info) {
    measured = measure(m, info)
    legend.show(v.mode, measured.rows[v.i])
    const field = values[v.mode]
    const floor = v.mode === 'Tune' ? 50 : 98
    if (!info) {
      band.setAttribute('x', v.i * width)
      const neutral = y(field.position(field.home))
      baseline(v.mode === 'Level' ? '' : 'M0 ' + neutral + 'h360')
    }
    if (info && v.mode === 'Tune') return
    const shape = data()
    for (const [i, { bar, mark }] of bars.entries()) {
      const value = field.get(shape, i)
      const pos = y(field.position(value))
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
    inspect: (i) => read('Mode ' + (i + 1), details(ring(i))),
    brush: (i) => ({ ...values[v.mode], initial: values[v.mode].get(data(), i) })
  })
  context(m, plot, v, choose)
  const ruler = pitchRuler(m, {
    label: 'Tune mode',
    range: values.Tune.max,
    key: 'cents',
    index: () => v.i,
    measure() {
      const { rows } = measure(m)
      return {
        tones: rows.map((r) => ({ frequency: r.frequency, height: Math.sqrt(clamp(r.level)) }))
      }
    }
  })
  listen(ruler)
  return [plot, ruler, toolbar(m, v, index, legend.meter, ring)]
}
