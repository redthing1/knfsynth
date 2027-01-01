import { math } from '../../host/wasm/module.js'
import { plotAxis } from '../fabric/adjustment.js'
import { resetGesture } from '../fabric/input.js'
import { canvas } from '../fabric/plot.js'
import { param } from '../workspace/context.js'
import { drag, pair, plotField } from '../workspace/controls.js'
import { activePlot, live, plotChanges } from '../workspace/live.js'
import { read } from '../workspace/readout.js'
import { fit, waveLine } from './source_trace.js'

export function pulse(m) {
  const plot = canvas(
    'Drag the circle for phase or the square for Duty · M to listen',
    'waveform pulse-layer'
  )
  const shade = plot.trace('pulse-window')
  const wave = plot.trace()
  const start = plot.handle('Pulse phase')
  const end = plot.handle('Duty', 'node pulse-width')
  let left, right

  // Show one complete turn. The pulse can cross the boundary, and its
  // two handles stay on different rows even at very small widths.
  const region = (a, b) => 'M' + 360 * a + ' 0H' + 360 * b + 'V100H' + 360 * a + 'Z'
  const draw = plotChanges(m, ['charge', 'duty', 'pulsePhase'], (model, rate) => {
    const tone = { ...model, id: m.id, phase: 75, width: 0, subTurns: 2 }
    const { samples, span } = math.waveform({ tone, rate, layer: 'pulse', key: null })
    wave(waveLine(samples, span / 2, fit(0.58, samples)))

    const turn = 0.25 - model.pulsePhase / 360
    left = turn - Math.floor(turn)
    const edge = left + model.duty / 100
    right = edge > 1 ? edge - 1 : edge
    shade(edge > 1 ? region(left, 1) + region(0, right) : region(left, right))
    start(left, 0.22)
    end(right, 0.78)
  })
  live(plot, () => draw())
  activePlot(plot, m, draw)

  const phase = param(m, 'pulsePhase')
  const duty = param(m, 'duty')
  function target({ x, y, w, h }) {
    const distance = (a, b) => Math.hypot((a - x) * w, (b - y) * h)
    const width = distance(right, 0.78)
    return width < 16 && width < distance(left, 0.22) ? 'duty' : 'pulsePhase'
  }
  plotField(plot, m, target)
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  drag(
    plot,
    'Move pulse',
    (p) => {
      const width = target(p) === 'duty'
      const control = width ? duty : phase
      const across = plotAxis(
        control,
        p.w,
        (p.w * (control.max - control.min)) / (width ? 100 : 360)
      )
      return (q) => {
        across(width ? q.dx : -q.dx, q.travel('x').fine)
        read(control.name, control.format())
      }
    },
    (q, move) => move(q)
  )

  return [plot, pair(m, 'pulsePhase', 'Phase'), pair(m, 'duty')]
}
