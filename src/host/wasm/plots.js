import { framesAt } from '../../knf/patch/frames.js'
import { limits, fields as patchFields, defs, kinds } from '../../knf/patch/catalog.js'

// the editor borrows small buffers for one synchronous query. the audio worklet
// has a different instance of this module and never sees these settings.
export function plots(api) {
  const buffer = api.memory.buffer
  const parameters = new Float64Array(buffer, api.parameters(), limits.ports)
  const values = new Float64Array(buffer)
  const frames = [0, 1].map((i) => new Float64Array(buffer, api.frame(i), limits.harmonics))

  function set(kind, m) {
    const fields = patchFields[kind]
    for (let i = 0; i < fields.length; i++) {
      const key = fields[i]
      parameters[i] = m[key] ?? defs[kind][key]?.initial ?? 0
    }
    return kinds.indexOf(kind)
  }

  function waveform(m, rate) {
    const ptr = api.waveform(set(m.kind, m), rate)
    if (!ptr) throw Error('Missing waveform for ' + m.kind)
    return new Float32Array(buffer, ptr, api.wave_size())
  }

  function levels(m) {
    set('wave', m)
    frames[0].set(m.frames[0])
    frames[1].set(m.frames[1])
    return new Float64Array(buffer, api.levels(), limits.harmonics)
  }

  function transfer(m, freq, key = 60, rate = 48000) {
    const at = api.transfer(set(m.kind, m), freq, key, rate) / 8
    return [values[at], values[at + 1]]
  }

  function echo(m) {
    set('echo', m)
    const at = api.echo() / 8
    return [values[at], values[at + 1], values[at + 2]]
  }

  function spectrum(points, t, out, partial) {
    const [a, b, u] = framesAt(points, t)
    const count = partial == null ? a.levels.length : 1
    for (let k = 0; k < count; k++) {
      const i = partial ?? k
      const at = api.blend(a.levels[i], a.phases[i], b.levels[i], b.phases[i], u) / 8
      out[2 * k] = values[at]
      out[2 * k + 1] = values[at + 1]
    }
    return out
  }

  return {
    waveform,
    levels,
    transfer,
    echo,
    spectrum,
    hz: api.hz,
    db: api.gain,
    sin: api.sine,
    frac: api.frac,
    touch: (v, curve, floor = defs.main.floor.initial) => api.touch(v, curve, floor),
    drive: api.drive,
    gate: api.gate_length,
    protect: api.protect,
    stepTime: api.step_time,
    modeLevel: api.mode_level,
    clockTime: (seq, e) => api.onset(seq.bpm, seq.swing, e.step, e.offset),

    cutoff(m, key, rate) {
      set('filter', m)
      return api.cutoff(key, rate)
    },
    bankPitch(m, i) {
      set('bank', m)
      return api.partial_ratio(i, m.partials.offsets[i], m.partials.group[i])
    },
    duration(p, m) {
      set('lfo', m)
      return api.period(p.seq.bpm)
    },
    lfo(m, phase) {
      set('lfo', m)
      return api.lfo(phase)
    },
    envelope(m, t, gate = Infinity) {
      set('env', m)
      return api.envelope(t, gate)
    },
    mapValue(m, x) {
      set('map', m)
      return api.map_value(x)
    },
    response(m, x, via = 1, bipolar = false) {
      set('route', m)
      return api.response(x, m.via ? via : 1, bipolar)
    },
    zone(m, key, velocity) {
      set('part', m)
      return api.zone(key ?? -1, velocity ?? -1)
    }
  }
}
