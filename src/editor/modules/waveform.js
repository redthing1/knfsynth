import { bends, bindTone, toneGesture } from './tone.js'
import { math } from '../../host/wasm/module.js'
import { defs, waveStops } from '../../knf/patch/catalog.js'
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
import { namedStops } from '../workspace/stops.js'
import { axisTargets, drag, dragAxis, plotField } from '../workspace/controls.js'
import { live, timed, activePlot as active } from '../workspace/live.js'
import { sourceTrace, fit, waveLine } from './source_trace.js'
import { sourceScope } from './source_scope.js'
import { linkMode } from '../workspace/driver.js'
import { syncEditor } from './sync.js'
import { strikeScope } from './contact/strike.js'

const icons = ['sine', 'triangle', 'saw', 'square', 'bend']
const choices = {
  osc: { key: 'shape', labels: waveStops.map((name, i) => ({ name, icon: icons[i], text: '' })) },
  wrap: { key: 'fold', labels: defs.wrap.fold.labels },
  fmo: {
    key: 'harmonic',
    labels: Array.from({ length: defs.fmo.harmonic.max }, (_, i) => ({
      name: 'Harmonic ' + (i + 1),
      text: i + 1 + '×'
    }))
  }
}

export function bindShapeComparison(card) {
  const plot = card.querySelector('.waveform')
  bindTone(card, plot)
  const update = (e) => {
    const key = e.currentTarget.dataset.control.split('.')[1]
    const show = e.type === 'pointerenter' || e.type === 'focus'
    plot.compareSetting(key === 'duty' ? 'pulseMix' : key, show ? 0 : undefined)
  }
  for (const control of card.querySelectorAll(
    '[data-control$=".sub"], [data-control$=".pulseMix"], [data-control$=".duty"], [data-control$=".charge"]'
  )) {
    for (const type of ['pointerenter', 'pointerleave', 'focus', 'blur'])
      control.addEventListener(type, update)
  }
}

export function waveform(m) {
  const rows = m.kind === 'table' && val(m, 'cycles').rows.length > 1
  const [x, y] = {
    osc: ['shape', 'skew'],
    table: ['seek', rows ? 'row' : 'warp'],
    pulse: ['density', 'bend'],
    wrap: ['symmetry', 'turns'],
    fmo: ['harmonic', 'feedback'],
    noise: ['tone', 'grain']
  }[m.kind]
  const a = param(m, x)
  const b = param(m, y)
  const g = canvas(a.name + ' ↔ · ' + b.name + ' ↕', 'waveform')
  const scope = drawSource(g, m, { axes: [x, y], cycles: m.kind === 'wrap' ? 1 : 2 })
  axisTargets(g, m, x, y, scope)
  const bend = m.kind === 'osc' && toneGesture(m, g, scope)
  if (choices[m.kind]) {
    const { key, labels } = choices[m.kind]
    g.compareSetting = (key, value) => {
      if (g.compare?.[key] === value) return
      g.compare = value == null ? null : { [key]: value }
      g.reactive()
    }
    const preview = (value, patch, info) => {
      const shape = info?.controls?.[m.id] ? signal(m, key, info.controls) : value
      g.compareSetting(key, shape === val(m, key) ? undefined : shape)
    }
    g.waveStops = namedStops(m, key, labels, preview, { assigned: key !== 'shape' })
  }
  drag(
    g,
    'Shape ' + m.name,
    (point) => {
      if (scope?.editing()) return scope.begin(point)
      const grip = bend && bend(point)
      if (grip) return grip
      const { w, h } = point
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
  const sync = wire && linkMode(wire).clock && syncEditor(plot, wire, m)
  if (wire && !sync) {
    dragAxis(plot, wire, 'Depth', 'depth', 'depth')
    plotField(plot, wire, () => 'depth')
  } else if (!wire) dragAxis(plot, m, 'Tune', 'pitch', 'ratio')
  const strike = wire && strikeScope(wire, plot)
  drawSource(plot, m, { wire, cycles: inline ? 1 : 2, sync, strike })
  return { plot, controls: sync?.controls, strike: strike?.button }
}

export function drawSource(g, m, { axes, wire, cycles = 2, sync, divide, strike }) {
  const owner = part(m.id)
  const view = oscillatorView(owner, m)
  const { coupled, driven, links, receivers } = view
  if (receivers.size) g.text('Before live input')
  const selected = wire || links.find((w) => w.id === editor.view.together?.receiver)
  const input = selected || (axes && links.length === 1 ? links[0] : null)
  const clock = input && linkMode(input).clock ? input : null
  // A receiver with one clear input follows its selected attack, too.
  const attack = input && !wire ? strikeScope(input) : strike
  const pulse = m.kind === 'pulse'
  const table = m.kind === 'table'
  const gain = pulse ? 0.27 : m.kind === 'noise' ? 0.33 : 0.36
  const moving = incoming(editor.session.p, m.id).length > 0
  const animated = !coupled && (moving || pulse || table)
  const before = m.kind === 'noise' ? null : g.trace('base-line')
  const trace = g.trace()
  const motion = animated ? g.trace('motion-line') : null
  const scope = axes && m.kind !== 'noise' ? sourceScope(g, m, trace, before, clock, axes) : null
  if (selected && !wire) g.title += ' · Dashed without this input'
  else if (driven && !wire) g.title += ' · Dashed before inputs'
  else if (scope && m.kind === 'fmo') g.title += ' · Dashed without feedback'

  function frame(info, edited) {
    if (scope?.shaping()) return view.frame(info, true)
    const f = view.frame(info)
    attack?.project(f, info, edited)
    if (g.preview) f.tone = { ...f.tone, ...g.preview }
    if (divide) {
      f.layer = 'divided'
      return f
    }
    // compare a layer at the same gain, with all other inputs still playing.
    if (g.compare) f.dry = { tone: { ...f.tone, ...g.compare } }
    else if (selected || clock) {
      const skip = (selected || clock).id
      const inputs = f.inputs.map((node) => (node.id === skip ? { ...node, on: 0 } : node))
      f.dry = { inputs }
    } else if (driven) f.dry = { inputs: view.before(info) }
    else if (scope && m.kind === 'wrap' && f.tone.turns > 1 && f.tone.core < 100)
      f.dry = { tone: { ...f.tone, turns: 1 } }
    else if (scope && m.kind === 'fmo' && f.tone.feedback && f.tone.core)
      f.dry = { tone: { ...f.tone, feedback: 0 } }
    return f
  }

  function pitchLabel(info) {
    if (!scope) return
    const hz = math.tuned(waveSettings(m, info), math.hz(soundingPitch(owner, info)))
    scope.caption(fmt(hz) + ' Hz', ' · ' + notes.format(hz))
  }

  function project(frame, handles = false) {
    const { tone, inputs, layer } = frame
    let { scale } = frame
    const periods = divide ? tone.subTurns : cycles
    const wave = math.waveform({ ...frame, periods, clock: layer ? null : clock?.from })
    const { samples, span, hz } = wave
    scale ??=
      coupled ||
      table ||
      layer ||
      m.kind === 'wrap' ||
      m.kind === 'fmo' ||
      tone.charge ||
      tone.pulseMix ||
      tone.sub ||
      tone.peakGain
        ? fit(gain, samples)
        : gain
    const timing = sync
      ? sync.project(
          wave,
          inputs.find((node) => node.id === wire.id)
        )
      : null
    const peaks = handles && g.bends && !coupled ? bends(samples, span, scale, tone) : undefined
    return {
      path: waveLine(samples, span, scale),
      hz,
      span,
      scale,
      timing,
      peaks,
      clockHz: wave.clockHz
    }
  }
  const main = sourceTrace((frame) => project(frame, true))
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
    const f = frame(info, edited)
    if (!coupled) f.key = null
    if (g.startLine) f.scale = g.startScale
    const wave = layer === motion ? liveWave(f, edited) : main(f, edited)
    layer(wave.path)
    if (sync) sync.paint(wave.timing)
    if (clock && scope && val(clock, 'on') && val(clock, 'depth'))
      scope.caption(
        'Clock ' + fmt(wave.clockHz) + ' Hz',
        ' · ' + fmt(wave.hz / wave.clockHz, 3) + '×'
      )
    else if (coupled && scope)
      scope.caption(fmt(wave.hz) + ' Hz', ' · ' + fmt((wave.span * 1000) / f.rate) + ' ms')

    if (layer === motion || !before) return
    if (g.bends) {
      g.startScale = wave.scale
      if (wave.peaks) g.bends(wave.peaks)
    }
    before(
      g.startLine ?? (f.dry ? reference({ ...f, ...f.dry, scale: wave.scale }, edited).path : '')
    )
  }

  function update(info, meter) {
    if (scope?.enabled()) {
      motion?.('')
      scope.paint(frame(info, !meter), !meter)
      return
    }
    if (!coupled) pitchLabel(info)
    if (g.startLine) {
      motion?.('')
      if (!meter) draw(null, trace, true)
    } else if (motion && !g.compare) {
      if (!meter) draw(null, trace, true)
      draw(info, motion, !meter)
    } else if (!meter || coupled || animated) {
      motion?.('')
      draw(info, trace, !meter)
    }
  }

  let playing = false
  const observe = coupled || table ? timed : live
  observe(g, () => update(playing ? editor.audio.info : null, false))
  if (coupled || animated || scope)
    active(g, m, (info) => {
      playing = !!info
      update(info, true)
    })
  return scope
}
