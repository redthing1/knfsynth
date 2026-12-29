import { math } from '../../host/wasm/module.js'
import { div } from '../fabric/elements.js'
import { plotPoint } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { param } from '../workspace/context.js'
import { pair, plotField } from '../workspace/controls.js'
import { read } from '../workspace/readout.js'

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

function response(tone, pitch) {
  const { peakRatio: centre, peakWidth: width } = tone
  const top = 0.5 / pitch
  const end = position(top)
  const ratios = Array.from({ length: 129 }, (_, i) => ratioAt(0.01 + ((end - 0.01) * i) / 128))
  // sample the shoulders even when a narrow peak is only a pixel wide.
  for (let i = -16; i <= 16; ++i) {
    const at = centre + (i * width) / 16
    if (at > 0 && at < top) ratios.push(at)
  }
  ratios.sort((a, b) => a - b)
  const curve = math.peakCurve(tone, pitch, ratios)
  return ratios.map((r, i) => plotPoint(position(r), level(curve[i]), i === 0)).join('')
}

export function peakEditor(plot, source, ordinary, editing) {
  const curve = plot.trace('peak-response')
  const handle = plot.handle('Peak', 'node peak-point')
  handle.element.hidden = true
  let last
  plotField(plot, source, () => (editing() ? 'peakGain' : null))
  const fields = div(
    ordinary.className + ' peak-fields',
    pair(source, 'peakRatio', 'Harm.'),
    pair(source, 'peakGain', 'Gain'),
    pair(source, 'peakWidth')
  )
  ordinary.after(fields)

  function show() {
    const on = editing()
    ordinary.hidden = on
    fields.hidden = !on
    if (!on) {
      last = null
      curve('')
      handle.element.hidden = true
    }
  }

  function paint(tone, pitch) {
    const { peakRatio, peakGain, peakWidth } = tone
    if (
      last?.pitch === pitch &&
      last.peakRatio === peakRatio &&
      last.peakGain === peakGain &&
      last.peakWidth === peakWidth
    )
      return
    last = { pitch, peakRatio, peakGain, peakWidth }
    curve(response(tone, pitch))
    handle(position(peakRatio), level(peakGain))
    handle.element.classList.toggle('dim', peakRatio * pitch >= 0.49)
  }

  function begin(data, point) {
    const ratio = param(source, 'peakRatio')
    const gain = param(source, 'peakGain')
    const { x, w, h } = point
    const start = position(ratio.value)
    const db = gain.value
    const snap = (x, fine) => {
      const f = ratioAt(clamp(x, position(ratio.min), position(ratio.max)))
      if (fine) return f
      const tone = data && nearest(data, x)
      const hit = tone && Math.abs(tone.x - x) * w < 4 ? tone.ratio : f
      const closest = Math.round(hit)
      return Math.abs(hit - closest) < 0.035 ? closest : hit
    }
    // pick up the handle without a jump, or grab another partial by its stem.
    const near = Math.abs(x - start) * w < 5
    const at = near ? ratio.value : ratio.clamp(snap(x, point.ev.shiftKey))
    return (q) => {
      const { dx, dy, fine } = q.travel()
      ratio.set(Math.abs(q.dx * w) <= 2 ? at : snap(position(at) + dx, fine))
      gain.set(Math.abs(q.dy * h) <= 2 ? db : db - span * dy)
      read(ratio.format(), gain.format())
    }
  }
  return { show, paint, begin }
}
