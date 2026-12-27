import { math } from '../../host/wasm/module.js'
import { fields } from '../../knf/patch/catalog.js'
import { fmt, midi } from '../fabric/parameter.js'
import { canvas, curve } from '../fabric/plot.js'
import { clamp, incoming } from '../model/patch.js'
import { val, param, signal, part, editor } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { live, activePlot as active } from '../workspace/live.js'

function model(node, controls) {
  const settings = { kind: node.kind, id: node.id, to: node.to }
  for (const key of fields[node.kind]) settings[key] = signal(node, key, controls)
  if (node.kind === 'wave') settings.frames = val(node, 'frames')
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
  const osc = m.kind === 'osc',
    pulse = m.kind === 'pulse',
    k = osc ? 'skew' : pulse ? 'density' : 'tone'
  const g = canvas(
    osc
      ? 'Drag to change warp'
      : pulse
        ? 'Drag for pulse density and sweep'
        : 'Drag for colour and grain',
    'waveform'
  )
  const owner = part(m.id)
  const inputs = upstream(m, owner.sources)
  const coupled = m.to || inputs.length
  const reference = inputs.length ? g.trace('base-line') : null
  const trace = g.trace()
  const gain = pulse ? 0.27 : osc ? 0.36 : 0.33

  function path(settings, rate, inputs, key, controls) {
    const duration = signal(owner.amp, 'duration', controls)
    const samples = math.waveform(settings, rate, inputs, key, duration)
    const n = samples.length - 1
    return curve(n, (t) => clamp(0.5 - gain * samples[Math.round(t * n)], 0.014, 0.986))
  }

  drag(
    g,
    'Shape ' + m.name,
    () => true,
    (q) => {
      editor.session.update(m, k, param(m, k).at(q.x))
      if (!osc) editor.session.update(m, pulse ? 'bend' : 'grain', 100 * (1 - q.y))
    }
  )

  if (coupled) {
    g.title += ' · preview from note start' + (reference ? ' · dashed before inputs' : '')
    function paint(info) {
      const rate = editor.audio?.sampleRate || 48000
      const key = info?.timing?.[owner.id]?.pitch ?? 60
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
