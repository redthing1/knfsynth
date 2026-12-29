import { math } from '../../host/wasm/module.js'
import { fields, shapes } from '../../knf/patch/catalog.js'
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
  const reference = inputs.length ? g.trace('base-line') : null
  const trace = g.trace()
  const pulse = m.kind === 'pulse'
  const gain = pulse ? 0.27 : m.kind === 'noise' ? 0.33 : 0.36

  function path(settings, rate, inputs, key, controls) {
    const duration = signal(owner.amp, 'duration', controls)
    const { samples, hz, span } = math.waveform(settings, rate, inputs, key, duration, 2)
    if (key != null) {
      g.text(fmt(hz) + ' Hz · ' + fmt((span * 1000) / rate) + ' ms')
    }
    let displayGain = gain
    if (m.kind === 'table') {
      let peak = 0
      for (const v of samples) peak = Math.max(peak, Math.abs(v))
      displayGain = Math.min(gain, 0.48 / (peak || 1))
    }
    // end at the same fraction of a cycle even when it falls between samples.
    const intervals = Math.min(samples.length, math.waveSamples) - 1
    return curve(intervals, (t) => {
      const at = t * span
      const i = Math.min(Math.floor(at), samples.length - 2)
      const value = samples[i] + (at - i) * (samples[i + 1] - samples[i])
      return clamp(0.5 - displayGain * value, 0.014, 0.986)
    })
  }

  const wave = m.kind === 'osc'
  drag(
    g,
    'Shape ' + m.name,
    () => ({ x: val(m, x), y: val(m, y) }),
    (q, initial) => {
      if (wave) {
        // allow a little hand movement on either axis without changing the other.
        const dx = Math.abs(q.dx * q.w) > 2 ? q.dx : 0
        const dy = Math.abs(q.dy * q.h) > 2 ? q.dy : 0
        const scale = q.ev.shiftKey ? 0.1 : 1
        editor.session.update(m, x, initial.x + dx * param(m, x).max * scale)
        editor.session.update(m, y, initial.y - dy * 100 * scale)
        read(param(m, x).format(), 'Warp ' + param(m, y).format())
        return
      }
      editor.session.update(m, x, param(m, x).at(q.x))
      editor.session.update(m, y, y === 'warp' ? initial.y - 200 * q.dy : 100 * (1 - q.y))
    }
  )

  if (coupled) {
    if (reference) g.title += ' · Dashed before inputs'
    const dry = pitchReferences(owner, [m])
    const tuning = pitchReferences(owner, [m, ...inputs])
    function paint(info) {
      const rate = editor.audio?.sampleRate || 48000
      const key = soundingPitch(owner, info)
      const target = waveSettings(m, info)
      const pitch = (node) => ({ ...waveSettings(node, info), to: '' })
      if (reference) reference(path(target, rate, dry.map(pitch), key, info?.controls))
      const sources = inputs.map((source) => waveSettings(source, info))
      sources.push(...tuning.map(pitch))
      trace(path(target, rate, sources, key, info?.controls))
    }
    let playing = false
    live(g, () => {
      if (!playing) paint()
    })
    active(g, m, (info) => {
      playing = !!info
      paint(info)
    })
  } else {
    const moving = incoming(editor.session.p, m.id).length
    const shape = (info) =>
      path(waveSettings(m, info), editor.audio?.sampleRate || 48000, [], null, info?.controls)
    live(g, () => trace(shape()))
    const table = m.kind === 'table'
    if (moving || pulse || table) {
      const snap = g.trace('motion-line')
      active(g, m, (i) => {
        const stretched = signal(owner.amp, 'duration', i?.controls) !== val(owner.amp, 'duration')
        const scan = table && (val(m, 'clock') !== 3 || i?.scan?.[m.id]?.groupSeek != null)
        snap(i && (moving || stretched || scan) ? shape(i) : '')
      })
    }
  }
  return g
}
