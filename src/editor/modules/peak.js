import { math } from '../../host/wasm/module.js'
import { hasPeakBand } from '../../knf/patch/catalog.js'
import { div } from '../fabric/elements.js'
import { plotPoint } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { param } from '../workspace/context.js'
import { pair } from '../workspace/controls.js'
import { read } from '../workspace/readout.js'
import { peakOutput } from './source_strip.js'

// keep the low harmonics in the same columns across octaves. the upper
// third of the plot still shows high partials and modulation sidebands.
export const position = (ratio) => 0.01 + (0.98 * ratio) / (ratio + 6)
const ratioAt = (x) => (6 * (x - 0.01)) / (0.99 - x)
const span = 80
export const level = (db) => Math.max(0.01, 0.235 - db / span)

export function nearest(data, x) {
  if (x == null) return data.main
  return data.points.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a), data.main)
}

export function harmonic(ratio) {
  const closest = Math.round(ratio)
  return closest > 0 && Math.abs(ratio - closest) < 0.035 ? closest : ratio
}

function response(tone, pitch, scale, curve, pass) {
  const { peakRatio: centre, peakWidth: width } = tone
  const top = 0.5 / pitch
  const end = position(top * scale)
  const ratios = Array.from(
    { length: 129 },
    (_, i) => ratioAt(0.01 + ((end - 0.01) * i) / 128) / scale
  )
  // sample the shoulders even when a narrow peak is only a pixel wide.
  for (let i = -16; i <= 16; ++i) {
    const at = centre + (i * width) / 16
    if (at > 0 && at < top) ratios.push(at)
  }
  ratios.sort((a, b) => a - b)
  function line(values, height) {
    return ratios.map((r, i) => plotPoint(position(r * scale), height(values[i]), i === 0)).join('')
  }
  curve(line(math.peakCurve(tone, pitch, ratios), level))
  if (pass) {
    const gain = 10 ** (tone.peakGain / 20)
    const shape = line(math.peakCurve(tone, pitch, ratios, true), (a) => 1 - 0.96 * (a / gain) ** 2)
    pass(shape + 'V100H0Z')
  }
}

export function peakEditor(plot, source, ordinary, clock) {
  const split = hasPeakBand(source.kind)
  const pass = split && plot.trace('peak-pass')
  if (pass) plot.svg.prepend(pass.element)
  const curve = plot.trace('peak-response')
  const handle = plot.handle('Peak', 'node peak-point')
  handle.element.hidden = true
  let last
  const fields = div(
    ordinary.className + ' peak-fields',
    pair(source, 'peakRatio', clock ? 'Osc.' : 'Harm.'),
    pair(source, 'peakGain', 'Gain'),
    pair(source, 'peakWidth'),
    split && peakOutput(source)
  )
  ordinary.after(fields)

  function show(on) {
    fields.hidden = !on
    if (!on) {
      last = null
      curve('')
      if (pass) pass('')
      handle.element.hidden = true
    }
  }

  function paint(tone, pitch, scale) {
    const { peakRatio, peakGain, peakWidth } = tone
    if (
      last?.pitch === pitch &&
      last.scale === scale &&
      last.peakRatio === peakRatio &&
      last.peakGain === peakGain &&
      last.peakWidth === peakWidth
    )
      return
    last = { pitch, scale, peakRatio, peakGain, peakWidth }
    response(tone, pitch, scale, curve, pass)
    handle(position(peakRatio * scale), level(peakGain))
    handle.element.classList.toggle('dim', peakRatio * pitch >= 0.49)
  }

  function begin(data, point, opening) {
    const ratio = param(source, 'peakRatio')
    const gain = param(source, 'peakGain')
    const { x, w, h } = point
    // sync labels the spectrum in clock harmonics. the filter still
    // follows the oscillator, so convert only at the control boundary.
    const scale = data?.scale ?? 1
    const start = position(ratio.value * scale)
    const db = gain.value
    const snap = (x, fine, radius) => {
      const f = ratioAt(clamp(x, position(ratio.min * scale), position(ratio.max * scale)))
      if (fine) return f / scale
      const tone = data && nearest(data, x)
      const hit = tone && Math.abs(tone.x - x) * w < radius ? tone.ratio : f
      return harmonic(hit) / scale
    }
    // pick up the handle without a jump, or grab another partial by its stem.
    const near = !opening && Math.abs(x - start) * w < 5
    const at = near ? ratio.value : ratio.clamp(snap(x, point.ev.shiftKey, opening ? 9 : 4))
    return (q) => {
      const { dx, dy, fine } = q.travel()
      ratio.set(Math.abs(q.dx * w) <= 2 ? at : snap(position(at * scale) + dx, fine, 4))
      gain.set(Math.abs(q.dy * h) <= 2 ? db : db - span * dy)
      read(ratio.format(), gain.format())
    }
  }
  return { show, paint, begin }
}
