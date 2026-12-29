import { math } from '../../host/wasm/module.js'
import { plotAxis } from '../fabric/adjustment.js'
import { fmt } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { incoming } from '../model/patch.js'
import { notes } from '../model/notes.js'
import { oscillatorView } from '../workspace/oscillator.js'
import {
  val,
  param,
  signal,
  part,
  editor,
  waveSettings,
  soundingPitch
} from '../workspace/context.js'
import { read } from '../workspace/readout.js'
import { drag, dragAxis, plotField } from '../workspace/controls.js'
import { live, activePlot as active } from '../workspace/live.js'
import { sourceTrace, fit, waveLine } from './source_trace.js'
import { sourceScope } from './source_scope.js'

export function bindShapeComparison(card) {
  const plot = card.querySelector('.waveform')
  const update = (e) => {
    const key = e.currentTarget.dataset.control.split('.')[1]
    const show = e.type === 'pointerenter' || e.type === 'focus'
    plot.compareSetting(key === 'duty' ? 'pulseMix' : key, show ? 0 : undefined)
  }
  for (const control of card.querySelectorAll(
    '[data-control$=".pulseMix"], [data-control$=".duty"], [data-control$=".charge"]'
  )) {
    for (const type of ['pointerenter', 'pointerleave', 'focus', 'blur'])
      control.addEventListener(type, update)
  }
}

export function waveform(m) {
  const rows = m.kind === 'table' && val(m, 'cycles').rows.length > 1
  const [x, y, hint] = {
    osc: ['shape', 'skew', 'Wave ↔ · Warp ↕'],
    table: rows ? ['seek', 'row', 'Wave ↔ · Row ↕'] : ['seek', 'warp', 'Position ↔ · Warp ↕'],
    pulse: ['density', 'bend', 'Density ↔ · Sweep ↕'],
    noise: ['tone', 'grain', 'Colour ↔ · Grain ↕']
  }[m.kind]
  const g = canvas(hint, 'waveform')
  const scope = drawSource(g, m, true)
  if (m.kind === 'osc') {
    g.compareSetting = (key, value) => {
      if (g.compare?.[key] === value) return
      g.compare = value == null ? null : { [key]: value }
      g.reactive()
    }
    g.compareShape = (value, patch, info) => {
      const shape = info?.controls?.[m.id] ? signal(m, 'shape', info.controls) : value
      g.compareSetting('shape', shape === val(m, 'shape') ? undefined : shape)
    }
  }
  drag(
    g,
    'Shape ' + m.name,
    (point) => {
      if (scope?.editing()) return scope.begin(point)
      const { w, h } = point
      const a = param(m, x),
        b = param(m, y)
      const horizontal = plotAxis(a, w),
        vertical = plotAxis(b, h)
      return ({ dx, dy, ev }) => {
        horizontal(dx, ev.shiftKey)
        vertical(-dy, ev.shiftKey)
        const first = x === 'shape' ? a.format() : a.name + ' ' + a.format()
        read(first, b.name + ' ' + b.format())
      }
    },
    (point, move) => move(point)
  )

  return scope ? [g, scope.footer] : g
}

export function wireDisplay(m, wire, inline = false) {
  const name = wire
    ? m.name + ' · Drag depth · Dashed without this input'
    : m.name + ' · Tune ↔ · Ratio ↕'
  const plot = canvas(name, inline ? 'waveform wire-curve' : 'waveform wire-scope')
  if (wire) {
    dragAxis(plot, wire, 'Depth', 'depth', 'depth')
    plotField(plot, wire, () => 'depth')
  } else dragAxis(plot, m, 'Tune', 'pitch', 'ratio')
  drawSource(plot, m, false, wire, inline ? 1 : 2)
  return plot
}

function drawSource(g, m, editing, wire, cycles = 2) {
  const owner = part(m.id)
  const view = oscillatorView(owner, m)
  const { coupled, driven } = view
  const pulse = m.kind === 'pulse'
  const table = m.kind === 'table'
  const gain = pulse ? 0.27 : m.kind === 'noise' ? 0.33 : 0.36
  const moving = incoming(editor.session.p, m.id).length > 0
  const animated = !coupled && (moving || pulse || table)
  const before = m.kind === 'noise' ? null : g.trace('base-line')
  const trace = g.trace()
  const motion = animated ? g.trace('motion-line') : null
  const scope = editing && m.kind !== 'noise' ? sourceScope(g, m, trace, before) : null
  if (driven && !wire) g.title += ' · Dashed before inputs'

  function frame(info) {
    if (scope?.warping()) return view.frame(info, true)
    const f = view.frame(info)
    // compare Pulse at the same gain, with all other inputs still playing.
    if (wire) {
      const inputs = f.inputs.map((node) => (node.id === wire.id ? { ...node, on: 0 } : node))
      f.dry = { inputs }
    } else if (g.compare) f.dry = { tone: { ...f.tone, ...g.compare } }
    else if (driven) f.dry = { inputs: view.before(info) }
    return f
  }

  function pitchLabel(info) {
    if (!scope) return
    const hz = math.tuned(waveSettings(m, info), math.hz(soundingPitch(owner, info)))
    scope.caption(fmt(hz) + ' Hz', ' · ' + notes.format(hz))
  }

  function project({ tone, rate, inputs, key, duration, scale }) {
    const { samples, span, hz } = math.waveform(tone, rate, inputs, key, duration, cycles)
    scale ??= table || tone.charge || tone.pulseMix || tone.peakGain ? fit(gain, samples) : gain
    return { path: waveLine(samples, span, scale), hz, span, scale }
  }
  const main = sourceTrace(project)
  const reference = sourceTrace(project)
  const liveWave = motion && sourceTrace(project)

  // a second line shows motion on a lone source. on coupled sources
  // compare the same note with and without its audio input instead.
  function draw(info, layer, edited) {
    if (layer === motion) {
      const scan = table && (val(m, 'clock') !== 3 || info?.scan?.[m.id]?.groupSeek != null)
      const duration = signal(owner.amp, 'duration', info?.controls)
      if (!info || (!moving && !scan && duration === val(owner.amp, 'duration'))) return layer('')
    }
    const f = frame(info)
    if (!coupled) f.key = null
    const wave = layer === motion ? liveWave(f, edited) : main(f, edited)
    layer(wave.path)
    if (coupled && scope)
      scope.caption(fmt(wave.hz) + ' Hz', ' · ' + fmt((wave.span * 1000) / f.rate) + ' ms')

    if (layer === motion || !before) return
    before(f.dry ? reference({ ...f, ...f.dry, scale: wave.scale }, edited).path : '')
  }

  function update(info, meter) {
    if (scope?.enabled()) {
      motion?.('')
      scope.paint(frame(info), !meter)
      return
    }
    if (!coupled) pitchLabel(info)
    if (motion && !g.compare) {
      if (!meter) draw(null, trace, true)
      draw(info, motion, !meter)
    } else if (!meter || coupled || animated) {
      motion?.('')
      draw(info, trace, !meter)
    }
  }

  let playing = false
  live(g, () => update(playing ? editor.audio.info : null, false))
  if (coupled || animated || scope)
    active(g, m, (info) => {
      playing = !!info
      update(info, true)
    })
  return scope
}
