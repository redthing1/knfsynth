import { math } from '../../host/wasm/module.js'
import { isOscillator } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { div, pressed, row, short, span } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { cyclePhase } from '../model/oscillators.js'
import { compactName, param, part, val } from '../workspace/context.js'
import { dragAxis, plotAxes } from '../workspace/controls.js'
import { activePlot, live, refresh, timed } from '../workspace/live.js'
import { oscillatorView, sourcePitch } from '../workspace/oscillator.js'
import { fit, sourceTrace, waveLine } from './source_trace.js'

function offsets(reference, voice) {
  const phase = param(voice, 'phase')
  const stops = [0, 25, 50, 75].map((offset) => {
    const target = () => cyclePhase(val(reference, 'phase') + offset)
    const name = offset ? offset + '% ahead of ' + reference.name : 'Align with ' + reference.name
    const button = short(name, offset * 3.6 + '°', () => phase.set(target()))
    return live(button, () => pressed(button, Math.abs(cyclePhase(phase.value) - target()) < 0.001))
  })
  return row('phase-stops', stops)
}

function mixPlot(voices, voice) {
  const owner = part(voice.id)
  const views = voices.map((m) => oscillatorView(owner, m))
  const traces = views.map(() => sourceTrace(math.stereoWave))
  const index = voices.indexOf(voice)
  const plot = canvas(
    'Sum before effects · Drag ' + voice.name + ' ↔ Phase · ↕ Level',
    'voice-sum'
  )
  if (views.some((view) => view.receivers.size)) plot.text('Before live input')
  const guide = plot.trace('mix-source')
  const right = plot.trace('mix-right')
  const left = plot.trace()
  let previous, cycles, playing

  function paint(info, edited) {
    const frames = views.map((view) => view.frame(info))
    const [base] = frames
    const periods = (2 * math.hz(base.key)) / sourcePitch(base)
    const waves = frames.map((frame, i) => {
      frame.periods = periods
      const beat = info?.tuning?.[frame.tone.id]
      if (i && beat && Math.abs(beat.hz) <= 10)
        frame.tone.phase = cyclePhase(base.tone.phase + Math.round(beat.phase * 100000) / 1000)
      return traces[i](frame, edited)
    })
    if (previous && waves.every((wave, i) => wave === previous[i])) return
    previous = waves
    const { span } = waves[0]
    const a = new Float32Array(waves[0].left.length)
    const b = new Float32Array(a.length)
    for (const wave of waves) {
      for (let i = 0; i < a.length; ++i) {
        a[i] += wave.left[i]
        b[i] += wave.right[i]
      }
    }
    // keep the scale through cancellation. an almost silent pair
    // would look like a full-strength oscillator if normalised.
    const scale = fit(fit(0.29, a), b)
    cycles = (span * sourcePitch(frames[index])) / base.rate
    const target = frames[index].tone.pan > 0 ? waves[index].right : waves[index].left
    guide(waveLine(target, span, scale))
    right(b.some((x, i) => Math.abs(x - a[i]) > 1e-5) ? waveLine(b, span, scale) : '')
    left(waveLine(a, span, scale))
  }

  timed(plot, () => paint(playing, true))
  activePlot(plot, voice, (info) => {
    playing = info
    paint(info, false)
  })
  plot.dataset.listen = voice.id
  return dragAxis(plot, voice, 'Slide ' + voice.name, 'phase', 'level', (field, control) => {
    if (field !== 'phase') return
    // grab a feature of the wave. moving it right delays the oscillator.
    const start = control.value
    const range = 100 * cycles
    const origin = val(voices[0], 'phase')
    return (q) => {
      const { dx, fine } = q.travel('x')
      const next = start - range * dx
      const mark = origin + 25 * Math.round((next - origin) / 25)
      const distance = next - mark
      // a short plateau with continuous travel on either side.
      const radius = fine ? 0 : Math.min(1.5, (3 * range) / q.w)
      const pull = Math.max(0, 2 * radius - Math.abs(distance))
      const offset = Math.sign(distance) * Math.min(Math.abs(distance), pull)
      control.set(cyclePhase(next - offset))
    }
  })
}

export function tuningMix(voices) {
  const [reference, ...linked] = voices
  if (
    !linked.length ||
    !voices.every(isOscillator) ||
    !linked.every((m) => m.follows === reference.id)
  )
    return
  const mix = row('kf-panel tuning-mix')

  function show(voice) {
    const label = span('mix-label')
    const phase = offsets(reference, voice)
    let title
    if (linked.length === 1) {
      title = live(label, () => {
        const a = (val(reference, 'invert') ? '−' : '') + compactName(reference)
        const b = (val(voice, 'invert') ? ' − ' : ' + ') + compactName(voice)
        label.textContent = a + b
      })
    } else {
      const list = linked.map((m) => ({
        name: m.name,
        current: voice === m,
        action: () => show(m)
      }))
      title = menu(
        'Slide against ' + reference.name,
        list,
        span('mix-label', compactName(voice)),
        'flat'
      )
      title.append(symbol('down'))
    }
    const tools = div('mix-tools', title, plotAxes(voice, 'phase', 'level'), phase)
    mix.replaceChildren(mixPlot(voices, voice), tools)
    if (mix.isConnected) refresh()
  }
  show(linked[0])
  return mix
}
