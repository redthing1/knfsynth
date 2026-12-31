import { math } from '../../host/wasm/module.js'
import { plotAxis } from '../fabric/adjustment.js'
import { div, row } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { canvas } from '../fabric/plot.js'
import { editor, param } from '../workspace/context.js'
import { drag, pair, plotField } from '../workspace/controls.js'
import { tap } from '../workspace/listening.js'
import { activePlot, live, plotChanges } from '../workspace/live.js'
import { read } from '../workspace/readout.js'
import { namedStops } from '../workspace/stops.js'
import { fit, waveLine } from './source_trace.js'

const degrees = 720
const percent = 200
const fields = ['shape', 'skew', 'charge', 'pulseMix', 'duty', 'pulsePhase']

export function pulse(m) {
  const plot = canvas(
    'Phase ↔ · Pulse ↕ · Drag the square for Duty · M for pulse alone',
    'waveform pulse-layer'
  )
  plot.dataset.listen = m.id
  plot.dataset.band = 'pulse'
  const shade = plot.trace('pulse-window')
  const dry = plot.trace('base-line')
  const wet = plot.trace()
  const edges = plot.trace('pulse-edges')
  const start = plot.handle('Pulse phase')
  const end = plot.handle('Duty', 'node pulse-width')
  let left, right, preview

  const draw = plotChanges(m, fields, (model, rate, selected) => {
    const layer = selected === 'pulse' ? selected : undefined
    const mix = layer ? model.pulseMix : selected
    // two cycles starting half a turn in keep one full pulse in view at any phase.
    const tone = { ...model, id: m.id, phase: 50, width: 0, pulseMix: mix ?? model.pulseMix }
    const { samples, span } = math.waveform({ tone, rate, layer, key: null })
    const gain = fit(0.35, samples)
    wet(waveLine(samples, span, gain))
    if (!layer && tone.pulseMix) {
      tone.pulseMix = 0
      dry(waveLine(math.waveform({ tone, rate }).samples, span, gain))
    } else dry('')

    left = 0.25 - model.pulsePhase / degrees
    right = left + model.duty / percent
    shade('M' + 360 * left + ' 0H' + 360 * right + 'V100H' + 360 * left + 'Z')
    edges('M' + 360 * left + ' 0V100M' + 360 * right + ' 0V100')
    start(left, 0.18)
    end(right, 0.82)
  })
  function paint(info) {
    const { monitor, band } = editor.session
    draw(info, monitor === m.id && band === 'pulse' ? band : preview)
  }
  live(plot, () => paint())
  activePlot(plot, m, paint)

  const mix = param(m, 'pulseMix')
  const phase = param(m, 'pulsePhase')
  const duty = param(m, 'duty')
  function target({ x, y, w }) {
    const distance = Math.abs(x - right)
    if (distance * w < 10 && (Math.abs(x - left) * w >= 10 || y > 0.5)) return 'duty'
    return 'pulsePhase'
  }
  plot.addEventListener('pointermove', (e) => {
    if (e.buttons) return
    const field = plot.fieldAt({ x: e.clientX, y: e.clientY })
    plot.style.cursor = field.key === 'duty' ? 'ew-resize' : ''
  })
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
        (p.w * (control.max - control.min)) / (width ? percent : degrees)
      )
      const up = plotAxis(mix, p.h)
      return ({ dx, dy, ev }) => {
        across(width ? dx : -dx, ev.shiftKey)
        if (!width) up(-dy, ev.shiftKey)
        read(control.name + ' ' + control.format(), mix.name + ' ' + mix.format())
      }
    },
    (p, move) => move(p)
  )

  const level = namedStops(m, 'pulseMix', ['−100', '−50', 'Off', '+50', '+100'], (value) => {
    preview = value
    plot.reactive()
  })
  const settings = row(
    'pulse-settings',
    pair(m, 'pulsePhase', 'Phase'),
    tap(m, 'pulse'),
    level,
    pair(m, 'duty')
  )
  return row('module-content', div('display', plot, settings))
}
