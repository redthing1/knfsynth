import { math } from '../../host/wasm/module.js'
import { fields, shapes } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { fmt } from '../fabric/parameter.js'
import { canvas, curve } from '../fabric/plot.js'
import { clamp, incoming } from '../model/patch.js'
import { inputTree, pitchReferences } from '../model/oscillators.js'
import { val, param, signal, part, editor, sounding, soundingPitch } from '../workspace/context.js'
import { read } from '../workspace/readout.js'
import { drag } from '../workspace/controls.js'
import { live, activePlot as active } from '../workspace/live.js'

export function waveSettings(node, info) {
  const settings = { kind: node.kind, id: node.id, to: node.to, follows: node.follows }
  for (const key of fields[node.kind]) settings[key] = sounding(node, key, info)
  const drawing = shapes[node.kind]?.key
  if (drawing) settings[drawing] = val(node, drawing)
  return settings
}

// the next render reuses the same Wasm buffer, so finish reading this
// trace before requesting its reference.
function waveLine(samples, span, gain) {
  const intervals = Math.min(samples.length, math.waveSamples) - 1
  return curve(intervals, (t) => {
    const at = t * span
    const i = Math.min(Math.floor(at), samples.length - 2)
    const value = samples[i] + (at - i) * (samples[i + 1] - samples[i])
    return clamp(0.5 - gain * value, 0.014, 0.986)
  })
}

function fit(gain, samples) {
  let peak = 0
  for (const value of samples) peak = Math.max(peak, Math.abs(value))
  return Math.min(gain, 0.48 / (peak || 1))
}

export function bindPulseComparison(card) {
  const plot = card.querySelector('.waveform')
  const update = (e) => {
    const next = e.type === 'pointerenter' || e.type === 'focus'
    if (next === !!plot.comparePulse) return
    plot.comparePulse = next
    plot.reactive()
  }
  for (const control of card.querySelectorAll(
    '[data-control$=".pulseMix"], [data-control$=".duty"]'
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
  const owner = part(m.id)
  const inputs = inputTree(owner, m).filter((node) => node !== m)
  const coupled =
    m.to || inputs.length || m.follows || owner.sources.some((s) => s.follows === m.id)

  const pulse = m.kind === 'pulse'
  const classic = m.kind === 'osc'
  const table = m.kind === 'table'
  const gain = pulse ? 0.27 : m.kind === 'noise' ? 0.33 : 0.36
  const moving = incoming(editor.session.p, m.id).length > 0
  const animated = !coupled && (moving || pulse || table)
  const before = inputs.length || classic ? g.trace('base-line') : null
  const trace = g.trace()
  const motion = animated ? g.trace('motion-line') : null
  const dry = pitchReferences(owner, [m])
  const tuning = pitchReferences(owner, [m, ...inputs])
  if (inputs.length) g.title += ' · Dashed before inputs'

  drag(
    g,
    'Shape ' + m.name,
    ({ w, h }) => {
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

  // A second trace shows motion on a lone source. For coupled sources,
  // compare the same note with and without its audio input instead.
  function draw(info, layer) {
    const duration = signal(owner.amp, 'duration', info?.controls)
    if (layer === motion) {
      const scan = table && (val(m, 'clock') !== 3 || info?.scan?.[m.id]?.groupSeek != null)
      if (!info || (!moving && !scan && duration === val(owner.amp, 'duration'))) return layer('')
    }

    const rate = editor.audio?.sampleRate || 48000
    const key = coupled ? soundingPitch(owner, info) : null
    const tone = waveSettings(m, info)
    const pitch = (node) => ({ ...waveSettings(node, info), to: '' })
    const sources = inputs.map((node) => waveSettings(node, info))
    sources.push(...tuning.map(pitch))
    const sample = (settings, nodes = sources) =>
      math.waveform(settings, rate, nodes, key, duration, 2)
    const main = sample(tone)
    if (key != null) g.text(fmt(main.hz) + ' Hz · ' + fmt((main.span * 1000) / rate) + ' ms')
    const scale = table || tone.pulseMix ? fit(gain, main.samples) : gain
    layer(waveLine(main.samples, main.span, scale))

    if (layer === motion || !before) return
    // compare the pulse at the same gain, with all other inputs still playing.
    if (g.comparePulse && tone.pulseMix) {
      const ref = sample({ ...tone, pulseMix: 0 })
      before(waveLine(ref.samples, ref.span, scale))
    } else if (inputs.length) {
      const ref = sample(tone, dry.map(pitch))
      before(waveLine(ref.samples, ref.span, scale))
    } else before('')
  }

  let playing = false
  const overlay = () => motion && !g.comparePulse
  live(g, () => {
    const info = playing ? editor.audio.info : null
    if (overlay()) {
      draw(null, trace)
      draw(info, motion)
    } else {
      motion?.('')
      draw(info, trace)
    }
  })
  if (coupled || animated)
    active(g, m, (info) => {
      playing = !!info
      draw(info, overlay() ? motion : trace)
    })
  return g
}
