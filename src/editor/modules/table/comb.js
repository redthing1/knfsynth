import { math } from '../../../host/wasm/module.js'
import { defs } from '../../../knf/patch/catalog.js'
import { div, span } from '../../fabric/elements.js'
import { fmt } from '../../fabric/parameter.js'
import { plotPoint } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { sourcePitch } from '../../workspace/oscillator.js'
import { param } from '../../workspace/context.js'
import { pair } from '../../workspace/controls.js'
import { read } from '../../workspace/readout.js'
import { sourceTrace } from '../source_trace.js'

const last = defs.table.combStep.max
// leave room to grab the low harmonics on a narrow panel.
const extent = last + 1
const xAt = (h) => (2 * h) / (extent + h)
const harmonic = (x) => (extent * clamp(x)) / (2 - clamp(x))
const yAt = (amount) => 0.5 + 0.0044 * amount
const column = (x) => clamp(Math.round(harmonic(x)), 1, last)
const line = (h, y) => plotPoint(xAt(h), y, true) + 'V100'

function harmonics(frame) {
  const { rate, tone } = frame
  // the centre voice before phase bends. keep frequencies above the
  // drawing's Nyquist limit from reappearing among the first harmonics.
  const hz = Math.max(sourcePitch(frame), rate / (math.waveSamples - 1))
  const { after } = math.warpCycle(tone, hz, rate)
  const bins = math.cycleSpectrum(after.slice(0, -1))
  return Array.from({ length: last }, (_, i) => 2 * Math.hypot(bins[2 * i + 2], bins[2 * i + 3]))
}

function response(tone, levels, trace, before, shape) {
  const steps = 8
  const curve = math.combCurve(tone, 0, extent * steps + 1, 1 / steps)
  const gain = (i) => Math.hypot(curve[2 * i], curve[2 * i + 1])
  const height = (a) => clamp(0.13 - 0.33 * Math.log10(a), 0.04, 1)
  let dry = '',
    wet = '',
    path = ''
  for (let h = 1; h <= last; h++) {
    const value = levels[h - 1]
    const a = height(value)
    const b = height(value * gain(h * steps))
    if (a < 1) dry += line(h, a)
    if (b < 1) wet += line(h, b)
  }
  // centre the response on its own range. the first multiple stays
  // under the handle on both sides of zero.
  for (let i = 0; i <= extent * steps; i++) {
    const y = yAt(200 * (1 - gain(i)) - Math.abs(tone.odd))
    path += plotPoint(xAt(i / steps), y)
  }
  before(dry)
  trace(wet)
  shape(path)
}

export function combEditor(plot, source, ordinary, trace, before, caption) {
  const fields = div(
    ordinary.className + ' warp-fields',
    pair(source, 'combStep', 'Interval', true),
    pair(source, 'odd')
  )
  ordinary.after(fields)
  const measure = sourceTrace(harmonics)
  const shape = plot.trace('comb-response')
  const focus = plot.trace('comb-focus')
  const heard = span('comb-heard')
  plot.append(heard)
  const dot = plot.handle('Comb', 'node warp-point')
  const amount = param(source, 'odd')
  const interval = param(source, 'combStep')
  let lastLevels, depth, period

  function show(on) {
    plot.classList.toggle('comb', on)
    fields.hidden = !on
    dot.element.hidden = !on
    focus('')
    if (!on) {
      lastLevels = null
      shape('')
    }
  }

  function paint(frame, edited) {
    const { tone } = frame
    const raw = { ...tone, odd: 0, combStep: defs.table.combStep.initial, warp: 0, pull: 0 }
    const levels = measure({ ...frame, tone: raw }, edited)
    if (lastLevels === levels && depth === tone.odd && period === tone.combStep) return
    lastLevels = levels
    depth = tone.odd
    period = tone.combStep
    response(tone, levels, trace, before, shape)
    dot(xAt(period), yAt(depth))
    const sign = depth > 0 ? 'Cut' : 'Keep'
    caption(fmt(period, 2) + '×', depth ? ' · ' + sign + ' ' + fmt(Math.abs(depth), 0) + '%' : '')
  }

  function begin(point) {
    const x = xAt(interval.value)
    const y = yAt(amount.value)
    const distance = Math.hypot((point.x - x) * point.w, (point.y - y) * point.h)
    const grab = point.ev.shiftKey || (distance < 9 && column(point.x) === column(x))

    // pick up one axis without nudging the other. a diagonal pull opens both.
    let across = !grab,
      vertical = !grab
    return (q) => {
      const { dx, dy, fine } = q.travel()
      const horizontal = Math.abs(q.dx * point.w)
      const rise = Math.abs(q.dy * point.h)
      across ||= horizontal > clamp(rise / 3, 2, 8)
      vertical ||= rise > clamp(horizontal / 3, 2, 8)

      const at = harmonic((grab ? x : point.x) + dx)
      const value = ((grab ? y : point.y) - 0.5 + dy) / 0.0044
      if (across) interval.set(fine ? at : Math.round(at))
      if (vertical) amount.set(!fine && Math.abs(value) < 5 ? 0 : value)
      read('Interval ' + interval.format(), 'Comb ' + amount.format())
    }
  }

  const listen = {
    current: () => Math.round(period),
    at: column,
    select(h) {
      focus(line(h, 0))
      heard.textContent = h + '×'
      heard.classList.toggle('bottom', depth < 0)
      heard.style.left = 'clamp(11px, ' + 100 * xAt(h) + '%, 100% - 11px)'
    }
  }
  return {
    show,
    paint,
    begin,
    listen,
    field: (point) => (point.y > 0.8 ? 'combStep' : 'odd'),
    hint: 'Interval ↔ · Keep ↑ · Cut ↓ · Shift for fine · M to listen'
  }
}
