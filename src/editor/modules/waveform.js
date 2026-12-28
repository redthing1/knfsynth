import { math } from '../../host/wasm/module.js'
import { fields, shapes } from '../../knf/patch/catalog.js'
import { fmt, midi } from '../fabric/parameter.js'
import { canvas, curve } from '../fabric/plot.js'
import { clamp, incoming } from '../model/patch.js'
import { val, param, signal, part, editor, soundingPitch } from '../workspace/context.js'
import { read } from '../workspace/readout.js'
import { drag } from '../workspace/controls.js'
import { live, activePlot as active } from '../workspace/live.js'

function model(node, controls) {
  const settings = { kind: node.kind, id: node.id, to: node.to }
  for (const key of fields[node.kind]) settings[key] = signal(node, key, controls)
  const drawing = shapes[node.kind]?.key
  if (drawing) settings[drawing] = val(node, drawing)
  return settings
}

function upstream(m, nodes) {
  const needed = new Set([m.id])
  // new members of the set are visited too. keep patch order for summing.
  for (const id of needed) {
    for (const node of nodes) if (node.to === id) needed.add(node.id)
  }
  return nodes.filter((node) => node !== m && needed.has(node.id))
}

export function waveform(m) {
  const [x, y, hint] = {
    osc: ['shape', 'skew', 'Drag across to blend waves · up or down to warp'],
    table: ['seek', 'warp', 'Drag to scan · move up or down to warp'],
    pulse: ['density', 'bend', 'Drag for pulse density and sweep'],
    noise: ['tone', 'grain', 'Drag for colour and grain']
  }[m.kind]
  const g = canvas(hint, 'waveform')
  const owner = part(m.id)
  const inputs = upstream(m, owner.sources)
  const coupled = m.to || inputs.length
  const reference = inputs.length ? g.trace('base-line') : null
  const trace = g.trace()
  const pulse = m.kind === 'pulse'
  const gain = pulse ? 0.27 : m.kind === 'noise' ? 0.33 : 0.36

  function path(settings, rate, inputs, key, controls) {
    const duration = signal(owner.amp, 'duration', controls)
    const samples = math.waveform(settings, rate, inputs, key, duration)
    const n = samples.length - 1
    return curve(n, (t) => clamp(0.5 - gain * samples[Math.round(t * n)], 0.014, 0.986))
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
    g.title += ' · preview from note start' + (reference ? ' · dashed before inputs' : '')
    function paint(info) {
      const rate = editor.audio?.sampleRate || 48000
      const key = soundingPitch(owner, info)
      const target = model(m, info?.controls)
      if (reference) reference(path(target, rate, [], key, info?.controls))
      const sources = inputs.map((source) => model(source, info?.controls))
      trace(path(target, rate, sources, key, info?.controls))
      const span = ((math.waveSamples - 1) * 1000) / rate
      g.text(midi(clamp(Math.round(key), 0, 127)) + ' · ' + fmt(span) + ' ms')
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
    const shape = (controls) =>
      path(model(m, controls), editor.audio?.sampleRate || 48000, [], null, controls)
    live(g, () => trace(shape()))
    if (moving || pulse) {
      const snap = g.trace('motion-line')
      active(g, m, (i) => {
        const stretched = signal(owner.amp, 'duration', i?.controls) !== val(owner.amp, 'duration')
        snap(i && (moving || stretched) ? shape(i.controls) : '')
      })
    }
  }
  return g
}
