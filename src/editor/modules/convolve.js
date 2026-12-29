import { math } from '../../host/wasm/module.js'
import { defs, fields } from '../../knf/patch/catalog.js'
import { icon, pressed, row } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { Parameter, ms } from '../fabric/parameter.js'
import { canvas, fill } from '../fabric/plot.js'
import { impulseRange } from '../model/capture.js'
import { clamp } from '../model/patch.js'
import { editor } from '../workspace/context.js'
import { drag, dragAxis, pair, plotField, toggle } from '../workspace/controls.js'
import { cutAt, cutDisplay, moveCut } from '../workspace/cut.js'
import { activePlot, live, plotChanges } from '../workspace/live.js'
import { frequencyGrid, probe, responseLine } from './filter/curve.js'
import { dropRecording, outline, recordingFor, recordingMenu } from './recording.js'

function cut(m) {
  const plot = canvas('Drag the cut · Cross the ends to reverse', 'recording')
  const view = cutDisplay(plot)
  const fade = plot.trace('ir-fade')
  let prev
  const draw = plotChanges(
    m,
    ['start', 'time', 'pitch', 'fade', 'reverse'],
    (model, rate, frame) => {
      if (prev !== frame) {
        view.wave(outline(frame))
        prev = frame
      }
      const { a, b, ms: length } = impulseRange(frame, model)
      view.draw(a / 100, b / 100)
      plot.classList.toggle('cut-left', a + b < 100)
      const end = 3.6 * b
      const d = (3.6 * (a - b) * model.fade) / 300
      const taper = (y) => `M${end + 3 * d} ${y}C${end + 2 * d} ${y} ${end + d} 50 ${end} 50`
      fade(d ? taper(4) + taper(96) : '')
      plot.text((a > b ? '← ' : '') + ms(length / 2 ** (model.pitch / 12)))
    }
  )
  live(plot, () => draw(null, recordingFor(m)))
  activePlot(plot, m, (info) => draw(info, recordingFor(m)))
  function locate(q) {
    const frame = recordingFor(m)
    const { a, b } = impulseRange(frame, m)
    const hit = cutAt(q, a, b)
    const handle = hit.key === 'start' ? a : b
    // On a long recording the entire cut can fit under one fingertip.
    if (Math.abs(100 * q.x - handle) * q.w > 1200 || Math.abs(a - b) * q.w < 2400) hit.inner = true
    return { ...hit, frame }
  }
  plotField(plot, m, (q) => (locate(q).inner ? 'start' : 'time'))
  drag(plot, 'Impulse', locate, (q, state) => {
    const { frame, inner, key } = state
    const scale = frame.samples.length - 1
    if (!scale) return
    let { a, b } = state
    moveCut(q, state, (side, x) => {
      if (side === 'start') a = x
      else b = x
    })
    const session = editor.session
    if (!inner) {
      const reach = (100 * (Math.round(defs.convolve.time.max * 0.001 * frame.rate) - 1)) / scale
      if (key === 'start') a = clamp(a, b - reach, b + reach)
      else b = clamp(b, a - reach, a + reach)
      session.update(m, 'time', (1000 * (1 + Math.abs(b - a) * 0.01 * scale)) / frame.rate)
      session.update(m, 'reverse', +(a > b))
    }
    session.update(m, 'start', Math.min(a, b))
  })
  return plot
}

function spectrum(m) {
  const plot = canvas('Tune ↔ · Trim ↕', 'filter-result')
  const axis = new Parameter(defs.filter.cut)
  plot.trace('gate-line')('M0 40H360')
  const shade = plot.trace('shade')
  const line = plot.trace()
  const inspect = probe(plot)
  const draw = plotChanges(m, fields.convolve, (model, rate, recording) => {
    const grid = frequencyGrid(axis, [], rate, 244)
    const { curve } = math.filterStage({ ...model, recording }, grid.hz, 60, rate)
    const d = responseLine(grid, curve)
    line(d)
    shade(fill(d))
    inspect(grid, curve)
  })
  const paint = (info) => {
    if (!plot.hidden) draw(info, recordingFor(m))
  }
  live(plot, () => paint())
  activePlot(plot, m, paint)
  plotField(plot, m, () => 'pitch')
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return dragAxis(plot, m, 'Colour', 'pitch', 'trim')
}

export function convolve(m) {
  const wave = cut(m)
  const tone = spectrum(m)
  tone.hidden = true
  const swap = icon('Frequency response', 'eq', () => {
    wave.hidden = !wave.hidden
    tone.hidden = !wave.hidden
    pressed(swap, wave.hidden)
    const active = wave.hidden ? tone : wave
    active.reactive()
  })
  for (const graph of [wave, tone]) dropRecording(graph, m)
  const reverse = toggle(m, 'reverse', { icon: 'flip', style: 'icon' })
  return [wave, tone, row('take-picker', recordingMenu(m), reverse, swap, pair(m, 'trim'))]
}
