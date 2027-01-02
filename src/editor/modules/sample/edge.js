import { fmt } from '../../fabric/parameter.js'
import { canvas, wavePath } from '../../fabric/plot.js'
import { sampleExtent } from '../../model/material.js'
import { clamp } from '../../model/patch.js'
import { editor, val } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { live } from '../../workspace/live.js'
import { recordingFor } from '../recording.js'

// Keep the original samples under the pointer until the edge is released.
export function edgeView(frame, position, direction, fade = 0) {
  const last = frame.samples.length - 1
  const count = Math.min(last, Math.max(32, Math.round(Math.max(0.04, fade * 0.0016) * frame.rate)))
  const first = clamp(
    Math.round(position * last - count * (direction > 0 ? 0.23 : 0.77)),
    0,
    last - count
  )
  return { first, count, frame }
}

export function edgePlot(m, key) {
  const start = key === 'start'
  const name = start ? 'Start' : 'End'
  const plot = canvas(name + ' ↔ · Fade ↔ above the wave', 'recording sample-edge')
  const wave = plot.trace('take-wave')
  const mask = plot.trace('take-mask')
  const fade = plot.trace('edge-fade')
  const edge = plot.trace()
  const trim = plot.handle(name)
  const ramp = plot.handle('Fade')
  let view, fixed

  live(plot, () => {
    const frame = recordingFor(m)
    const a = val(m, key) * 0.01
    const b = val(m, start ? 'end' : 'start') * 0.01
    const sign = b < a ? -1 : 1
    const length = sampleExtent(frame)
    const reach = Math.min(Math.abs(a - b) * 0.5, val(m, 'fade') / length)
    const next = fixed ?? edgeView(frame, a, sign, reach * length)
    const { first, count } = next
    if (view?.frame !== frame || view.first !== first || view.count !== count) {
      const data = frame.samples.subarray(first, first + count + 1)
      wave(wavePath(data, true))
    }
    view = next
    const last = frame.samples.length - 1
    const x = (value) => (value * last - first) / count
    const point = x(a)
    const full = x(a + sign * reach)
    const left = 360 * Math.min(point, x(b))
    const right = 360 * Math.max(point, x(b))
    mask('M0 0H' + left + 'V100H0ZM360 0H' + right + 'V100H360Z')
    edge('M' + 360 * point + ' 0V100')
    fade('M' + 360 * full + ' 8L' + 360 * point + ' 50L' + 360 * full + ' 92')
    trim(point, 0.5)
    ramp(full, 0.08)
    plot.text(name + ' · ' + fmt(a * length, 2) + ' ms')
  })

  const field = (q) => (q.y < 0.26 ? 'fade' : key)
  plotField(plot, m, field)
  drag(
    plot,
    'Trim sample',
    (q) => {
      fixed = view
      const target = field(q)
      const direction = val(m, 'start') > val(m, 'end') ? -1 : 1
      return { target, value: val(m, target), sign: start ? direction : -direction }
    },
    (q, state) => {
      const delta = q.travel('x').dx * fixed.count
      const change =
        state.target === 'fade'
          ? (state.sign * 1000 * delta) / fixed.frame.rate
          : (100 * delta) / (fixed.frame.samples.length - 1)
      editor.session.update(m, state.target, state.value + change)
    },
    () => {
      fixed = null
      plot.reactive()
    }
  )
  return plot
}
