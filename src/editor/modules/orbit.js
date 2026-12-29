import { math } from '../../host/wasm/module.js'
import { div, mark, span } from '../fabric/elements.js'
import { plotAxis } from '../fabric/adjustment.js'
import { freq, ms } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { media, sampleExtent } from '../model/material.js'
import { fromCycle } from '../workspace/capture.js'
import { editor, part, val, sounding, soundingPitch } from '../workspace/context.js'
import { dragAxis, plotField } from '../workspace/controls.js'
import { activePlot, live } from '../workspace/live.js'
import { waveSettings } from './waveform.js'
import { fit, sourceTrace, waveLine } from './source_trace.js'

// the upper plot covers the recording. the lower one moves by one
// window at a time, even if the cut is several seconds long.
function finePosition(m, position) {
  const frame = media.frames.get(val(m, 'asset').id)
  const extent = (val(m, 'end') - val(m, 'start')) * 0.01
  const duration = sampleExtent(frame)
  const fraction = extent ? Math.min(1, val(m, 'orbitSpan') / (duration * Math.abs(extent))) : 0
  const initial = position.value
  const travel = Math.sign(extent) * 100 * fraction
  return (q) => editor.session.update(m, 'seek', initial + q.travel('x').dx * travel)
}

export function orbitDisplay(m, overview) {
  const cycle = canvas(
    'One cycle · Fine position ↔ · Span ↕ · Right-click for frame',
    'orbit-cycle bipolar'
  )
  const position = mark(span('orbit-time'), 'Centre of the sounding window')
  const pitch = mark(span('orbit-pitch'), 'Frequency of one round trip')
  const line = cycle.trace()
  const region = overview.trace('grain-region')
  const centre = overview.trace('orbit-mark')
  const owner = part(m.id)
  // the cycle shares Wasm scratch space with the other plots.
  const visible = new Float32Array(math.waveSamples - 1)
  const draw = sourceTrace(({ tone, key, rate }) => {
    const frame = media.frames.get(tone.asset.id)
    const view = math.orbit(tone, frame, math.hz(key), rate)
    const { radius, cycle: samples } = view
    const a = 360 * (view.centre - radius)
    const b = 360 * (view.centre + radius)
    region('M' + a + ' 0H' + b + 'V100H' + a + 'Z')
    centre('M' + 360 * view.centre + ' 0V100')
    visible.set(samples.subarray(0, -1))
    line(waveLine(samples, visible.length, fit(4, samples)))
    const time = ms(view.centre * sampleExtent(frame))
    const hz = freq(view.hz)
    if (position.textContent !== time) position.textContent = time
    if (pitch.textContent !== hz) pitch.textContent = hz
    return { tone, key, hz: view.hz }
  })
  let playing, shown
  const paint = () => {
    shown = draw({
      tone: waveSettings(m, playing),
      key: soundingPitch(owner, playing),
      rate: editor.audio?.sampleRate || 48000,
      inputs: []
    })
  }
  live(cycle, paint)
  activePlot(cycle, m, (info) => {
    playing = info
    paint()
  })

  plotField(cycle, m, () => 'orbitSpan')
  cycle.plotActions = () => {
    const { tone, key, hz } = shown
    const played = math.hz(key - sounding(owner.amp, 'pitch', playing))
    return fromCycle(visible, tone, 12 * Math.log2(hz / played))
  }
  dragAxis(cycle, m, 'Orbit', 'seek', 'orbitSpan', (key, p, start) => {
    if (key === 'seek') return finePosition(m, p)
    const move = plotAxis(p, start.h, Math.max(144, start.h))
    return (q) => move(-q.dy, q.travel('y').fine)
  })
  return div('orbit-view', overview, position, cycle, pitch)
}
