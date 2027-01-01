import { nodeNumber } from '../commands.js'
import { gridOf, blendIndex } from '../../knf/patch/cycles.js'
import { framesAt } from '../../knf/patch/frames.js'
import {
  limits,
  referenceBpm,
  imprintBands,
  trailBands,
  splitInputs,
  modStop,
  fields as patchFields,
  defs,
  followScan,
  kinds,
  shapes,
  contactPoint
} from '../../knf/patch/catalog.js'

// the editor borrows small buffers for one synchronous query. the audio worklet
// has a different instance of this module and never sees these settings.
const contactKeys = Object.keys(contactPoint)
export function plots(api) {
  const waveView = { trace: 0, spectrum: 1, capture: 2, divided: 3, stereo: 4, pulse: 5 }
  const waveSamples = 513
  const waveLimit = api.wave_size() - 1
  let buffer, parameters, values, frames, modes

  // a first large coupled waveform can grow the private wasm memory.
  function bind() {
    if (buffer === api.memory.buffer) return
    buffer = api.memory.buffer
    parameters = new Float64Array(buffer, api.parameters(), limits.ports)
    values = new Float64Array(buffer)
    modes = [0, 1, 2, 3].map((i) => new Float64Array(buffer, api.mode_input(i), limits.modes))
    frames = [0, 1, 2].map((i) => new Float64Array(buffer, api.frame(i), limits.harmonics))
  }
  bind()

  function set(kind, m) {
    const fields = patchFields[kind]
    for (let i = 0; i < fields.length; i++) {
      const key = fields[i]
      parameters[i] = m[key] ?? defs[kind][key]?.initial ?? 0
    }
    return kinds.indexOf(kind)
  }

  function writeContact(point, i) {
    let offset = api.contact_input() / 8 + i * contactKeys.length
    for (const key of contactKeys) values[offset++] = point[key] ?? contactPoint[key].initial
  }

  function writeContacts(points) {
    if (!points.length || points.length > limits.contacts) throw Error('Invalid contact count')
    points.forEach(writeContact)
    return points.length
  }

  function drawing(m) {
    frames[0].set(m.frames[0])
    frames[1].set(m.frames[1])
    if (m.frames[2]) frames[2].set(m.frames[2])
    else frames[2].fill(0)
  }

  function writeCycle(i, { at, samples }) {
    const offset = api.wave_cycle(i, at, samples.length)
    if (!offset) throw Error('Invalid wavetable cycle')
    bind()
    new Float32Array(buffer, offset, samples.length).set(samples)
  }

  function writeCut(samples, min = 3) {
    const ptr = api.cut_input(samples.length)
    bind()
    if (!ptr || samples.length < min)
      throw Error(
        'Choose a cut between ' + min + ' samples and ' + limits.recordingSeconds + ' seconds'
      )
    new Float32Array(buffer, ptr, samples.length).set(samples)
  }

  function partStack(count, detune, spread, pan = 0) {
    bind()
    const at = api.part_stack(count, detune, spread, pan) / 8
    if (!at) throw Error('Invalid part stack')
    return Array.from({ length: count }, (_, i) => {
      const start = at + i * 3
      return { index: values[start], cents: values[start + 1], pan: values[start + 2] }
    })
  }

  function unison(m, cursor = -1) {
    const at = api.unison(set(m.kind, m), cursor) / 8
    if (!at) throw Error('Unknown oscillator')
    return Array.from({ length: values[at] }, (_, i) => {
      const start = at + 1 + i * 7
      return {
        cents: values[start],
        phase: values[start + 1],
        pan: values[start + 2],
        lane: values[start + 3],
        weight: values[start + 4],
        slot: values[start + 5],
        tune: values[start + 6]
      }
    })
  }

  function stackWaves(m) {
    set('osc', m)
    const ptr = api.stack_waves()
    bind()
    const view = new Float32Array(buffer, ptr, 2)
    const stride = 4 + view[1]
    return Array.from({ length: view[0] }, (_, i) => {
      const at = ptr + 4 * (2 + i * stride)
      const [slot, lane, wave, warp] = new Float32Array(buffer, at, 4)
      return { slot, lane, wave, warp, samples: new Float32Array(buffer, at + 16, view[1]) }
    })
  }

  // keep the original knots so every head sees the same interpolation
  // as the playing voice, including members spread over different rows.
  function neighbours(points, percent) {
    const [a, b, mix] = framesAt(points, (percent || 0) * 0.01)
    return mix === 0 ? [a] : mix === 1 ? [b] : [a, b]
  }

  // Sample IDs refer to immutable audio. Drawings can be edited in place,
  // so reuse a decoded copy only while its actual points match.
  const materials = new Map()
  const encode = new TextEncoder()
  let retained = 0
  function waveMaterial(m) {
    const audio = m.recording
    const key = audio ?? JSON.stringify(m[shapes[m.kind].key])
    if (materials.has(key)) return materials.get(key)
    const data = audio ? audio.samples : encode.encode(key)
    if (materials.size === limits.chain || retained + data.byteLength > limits.fileBytes) {
      api.wave_clear()
      materials.clear()
      retained = 0
    }
    const slot = materials.size
    if (audio) {
      const ptr = api.wave_recording(slot, audio.rate, data.length)
      bind()
      if (!ptr) throw Error('Invalid sample input')
      new Float32Array(buffer, ptr, data.length).set(data)
    } else {
      const ptr = api.bytes(data.length)
      bind()
      if (!ptr) throw Error('Drawing too large')
      new Uint8Array(buffer, ptr, data.length).set(data)
      const ok = api.wave_drawing(slot, kinds.indexOf(m.kind), ptr, data.length)
      bind()
      if (!ok) throw Error('Invalid input drawing')
    }
    retained += data.byteLength
    materials.set(key, slot)
    return slot
  }

  function waveData(m) {
    if (m.kind === 'bank' || m.kind === 'field' || m.kind === 'take') return waveMaterial(m)
    if (m.kind === 'contact') return writeContacts(m.contacts)
    if (m.kind === 'wave') drawing(m)
    if (m.kind !== 'table') return 0
    const { blend, rows, group } = gridOf(m.cycles)
    const separate = group && m.groupClock != null && m.groupClock !== followScan
    const [first, last] = separate ? group : [0, 0]
    const mode = blendIndex(blend)
    const visible = new Map()
    function include(x, y) {
      for (const row of neighbours(rows, y)) {
        if (!visible.has(row)) visible.set(row, new Set())
        const frames = visible.get(row)
        for (const frame of neighbours(row.frames, x)) frames.add(frame)
      }
    }
    const spread = m.spreadX || m.spreadY || (separate && (m.groupSpreadX || m.groupSpreadY))
    if (m.unison > 1 && spread) {
      for (const { lane } of unison(m)) {
        include(m.seek + lane * m.spreadX, m.row + lane * m.spreadY)
        if (separate)
          include(m.groupSeek + lane * m.groupSpreadX, m.groupRow + lane * m.groupSpreadY)
      }
    } else {
      include(m.seek, m.row)
      if (separate) include(m.groupSeek, m.groupRow)
    }

    let start = 0
    let index = 0
    for (const row of rows) {
      const frames = visible.get(row)
      if (!frames) continue
      if (!api.wave_row(index++, row.at, start, frames.size, mode, first, last))
        throw Error('Invalid wavetable row')
      for (const frame of row.frames) if (frames.has(frame)) writeCycle(start++, frame)
    }
    return index
  }

  function blendCycle(a, b, t, blend) {
    writeCycle(0, a)
    writeCycle(1, b)
    const ptr = api.blend_cycle(blendIndex(blend), t)
    if (!ptr) throw Error('Invalid wave blend')
    bind()
    return Array.from(new Float32Array(buffer, ptr, a.samples.length))
  }

  function sourcePlot(frame, view) {
    const {
      tone: m,
      rate,
      inputs = [],
      key = view === waveView.trace ? null : 60,
      duration = defs.amp.duration.initial,
      bpm = referenceBpm,
      periods = 0,
      clock = null
    } = frame
    // the trace includes upstream sources, pitch references and the
    // connections between them. only sources occupy a rendering slot.
    const sources = inputs.filter((node) => node.kind !== 'wire')
    function ref(id) {
      if (!id) return 0
      if (id === m.id) return 1
      const index = sources.findIndex((n) => n.id === id)
      if (index < 0) throw Error('Missing oscillator connection')
      return index + 2
    }
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i]
      const ok = api.wave_input(
        i,
        ref(source.follows),
        set(source.kind, source),
        waveData(source),
        nodeNumber(source.id),
        ref(source.triggerFrom)
      )
      bind()
      if (!ok) throw Error('Invalid oscillator input')
      if (source.hitNumbers) {
        const ptr = api.wave_hit_numbers()
        if (!ptr || source.hitNumbers.length !== source.contacts.length)
          throw Error('Invalid strike selection')
        new Uint32Array(buffer, ptr, limits.contacts).set(source.hitNumbers)
      }
      for (const fx of source.modFx || []) {
        if (fx.kind === 'body') writeModes(fx.modes)
        const added = api.wave_effect(set(fx.kind, fx))
        bind()
        if (!added) throw Error('Invalid modulation insert')
      }
    }
    for (const wire of inputs) {
      if (wire.kind !== 'wire') continue
      set('wire', wire)
      const from = ref(wire.from)
      const stop = modStop(sources[from - 2], wire.modTap)
      const ok = api.wave_link(from, ref(wire.to), stop)
      bind()
      if (!ok) throw Error('Invalid oscillator connection')
    }
    const pitch = key ?? (sources.length ? 60 : null)
    const hz = pitch == null ? 0 : api.hz(pitch)
    // keep the true sample rate. two windows with different FM units
    // can look alike at one key and diverge as the player moves.
    const span = hz && periods ? Math.min(waveLimit, (periods * rate) / hz) : waveSamples - 1
    const length = Math.ceil(span) + 1
    const ptr = api.waveform(
      set(m.kind, m),
      ref(m.follows),
      rate,
      sources.length,
      hz,
      duration,
      bpm,
      waveData(m),
      nodeNumber(m.id),
      length,
      view,
      ref(clock)
    )
    bind()
    if (!ptr) throw Error('Missing waveform for ' + m.kind)
    if (view === waveView.stereo) {
      // a pair needs the first drawing to survive the next query.
      const channels = new Float32Array(buffer, ptr, 2 * length).slice()
      return { left: channels.subarray(0, length), right: channels.subarray(length), span }
    }
    if (view === waveView.capture) {
      const samples = new Float32Array(buffer, ptr, api.wave_capture_size())
      return { samples: samples.slice(), hz: api.wave_pitch() }
    }
    if (view === waveView.spectrum) {
      const count = new Float32Array(buffer, ptr, 1)[0]
      const peaks = new Float32Array(buffer, ptr + 4, 2 * count)
      const pitch = api.wave_pitch()
      return { peaks, hz: clock ? api.wave_clock_hz() : pitch, pitch }
    }
    if (clock) {
      const span = api.wave_clock_span()
      const read = (at) => new Float32Array(buffer, at, Math.ceil(span) + 1)
      return {
        samples: read(ptr),
        span,
        hz: api.wave_pitch(),
        clockHz: api.wave_clock_hz(),
        crossings: read(api.wave_crossings()),
        window: read(api.wave_window())
      }
    }
    return { samples: new Float32Array(buffer, ptr, length), span, hz: api.wave_pitch() }
  }

  function traceContour(m, plot, scale = 1) {
    set('contour', m)
    api.contour_start(m.line.loop)
    for (const p of m.line.held) api.contour_point(false, p.at, p.level, p.bend ?? 0)
    for (const p of m.line.release) api.contour_point(true, p.at, p.level, p.bend ?? 0)
    bind()
    return plot((age, gate) => api.contour_level(Math.min(age, gate) / scale, age - gate))
  }

  function levels(m) {
    set('wave', m)
    drawing(m)
    return new Float64Array(buffer, api.levels(), limits.harmonics)
  }

  function writeModes({ levels, cents, lengths, group }) {
    modes[0].set(levels)
    modes[1].set(cents)
    modes[2].set(lengths)
    if (group) modes[3].set(group)
    else modes[3].fill(1)
  }

  function resonances(m, key = 60, partner = false) {
    set('body', m)
    writeModes(m.modes)
    return modeList(api.resonances(key, partner), limits.modes, 5)
  }

  function surfaceProfile(m, index, count, strike, partner) {
    set('body', m)
    const pointer = api.surface_profile(index, count, strike, partner)
    if (!pointer) throw Error('Invalid contact profile')
    return values.slice(pointer / 8, pointer / 8 + count)
  }

  function modeList(pointer, length, stride = 3) {
    if (!pointer) throw Error('Invalid resonance preview')
    const start = pointer / 8
    return Array.from({ length }, (_, i) => {
      const j = start + i * stride
      const mode = { frequency: values[j], decay: values[j + 1], level: values[j + 2] }
      if (stride === 5) {
        mode.duration = values[j + 3]
        mode.strike = values[j + 4]
      }
      return mode
    })
  }

  function transfer(m, freq, key = 60, rate = 48000) {
    return filterCurve(m, [freq], key, rate)
  }

  // A chain of narrow phasers can put more turning points in one
  // response than fit in the shared waveform buffer.
  function responseGrid(kind, m, frequencies, rate, { band = 0, key = 60 } = {}) {
    if (kind === 'convolve') writeCut(m.recording.samples, 1)
    bind()
    const split = kind === 'phaser' && m.kind === 'parallel'
    const type = set(split ? m.kind : kind, m)
    const curve = new Float32Array(2 * frequencies.length)
    const delay = kind === 'phaser' ? new Float32Array(frequencies.length) : null
    const step = Math.floor(waveLimit / (delay ? 4 : 3))
    for (let i = 0; i < frequencies.length; i += step) {
      const hz = step >= frequencies.length ? frequencies : frequencies.slice(i, i + step)
      const n = hz.length
      new Float32Array(buffer, api.plot_grid(), n).set(hz)
      let at
      if (kind === 'phaser') at = api.phaser_curve(rate, n, split)
      else if (kind === 'convolve') at = api.convolver_curve(rate, n, m.recording.rate)
      else if (kind === 'comb' || kind === 'mesh' || kind === 'parallel')
        at = api.tuned_response(type, rate, n, key)
      else at = api.eq_curve(rate, n, band)
      if (!at) throw Error('Invalid filter preview')
      curve.set(new Float32Array(buffer, at, 2 * n), 2 * i)
      if (delay) delay.set(new Float32Array(buffer, at + 8 * n, n), i)
    }
    return { curve, delay }
  }

  function eqCurve(m, frequencies, rate = 48000, selected = 0) {
    return responseGrid('eq', m, frequencies, rate, { band: selected }).curve
  }

  function phaserCurve(m, frequencies, rate = 48000) {
    return responseGrid('phaser', m, frequencies, rate)
  }

  function filterStage(m, frequencies, key, rate, played) {
    const split = m.kind === 'parallel' && splitInputs[m.type]?.id
    if (m.kind === 'convolve' || m.kind === 'comb' || m.kind === 'mesh' || split === 'harmonics')
      return { ...responseGrid(m.kind, m, frequencies, rate, { key }), depth: 0 }
    if (m.kind === 'eq') return { curve: eqCurve(m, frequencies, rate), depth: 0 }
    if (m.kind === 'phaser' || split === 'stripes')
      return { curve: phaserCurve(m, frequencies, rate).curve, depth: 0 }
    const type = set(m.kind, m)
    const curve = new Float64Array(frequencies.length * 2)
    let depth = 0
    const high = played?.high || 0
    const damping = played?.damping || 0
    for (let i = 0; i < frequencies.length; i++) {
      const at = api.transfer(type, frequencies[i], key, rate, high, damping, !!m.driver) / 8
      curve[i * 2] = values[at]
      curve[i * 2 + 1] = values[at + 1]
      depth = values[at + 2]
    }
    return { curve, depth }
  }

  function filterCurve(m, frequencies, key, rate, played) {
    return filterStage(m, frequencies, key, rate, played).curve
  }

  function filterReference(frequencies, rate) {
    const curve = new Float64Array(frequencies.length * 2)
    for (let i = 0; i < frequencies.length; i++) {
      const at = api.filter_reference(frequencies[i] / rate) / 8
      curve[i * 2] = values[at]
      curve[i * 2 + 1] = values[at + 1]
    }
    return curve
  }

  function chorus(m, phase) {
    set('chorus', m)
    const at = api.chorus(phase) / 8
    const taps = []
    for (let i = 0; i < values[at]; ++i) {
      const row = at + 2 + 4 * i
      taps.push({
        start: values[row],
        end: values[row + 1],
        left: values[row + 2],
        right: values[row + 3]
      })
    }
    return { limit: values[at + 1], taps }
  }

  function room(m, rate = 48000, frequencies) {
    set('room', m)
    let grid
    if (frequencies) {
      if (frequencies.length > waveLimit) throw Error('Too many room frequencies')
      grid = new Float32Array(buffer, api.plot_grid(), frequencies.length)
      grid.set(frequencies)
    }
    let at = api.room(rate, grid?.length || 0) / 8
    const read = () => values[at++]
    const n = read(),
      decay = read(),
      treble = read(),
      rise = read()
    const arrivals = values.slice(at, at + n)
    at += n
    const point = () => ({ x: read(), y: read() })
    const listener = point(),
      reach = point(),
      source = point()
    const walls = Array.from({ length: read() }, point)
    const early = Array.from({ length: read() }, (_, i) => ({
      contact: walls[i],
      ms: read(),
      left: read(),
      right: read()
    }))
    const times = early.filter((r) => r.left || r.right).map((r) => r.ms)
    return {
      firstReflection: times.length ? Math.min(...times) : 0,
      lastReflection: times.length ? Math.max(...times) : 0,
      decay,
      treble,
      rise,
      arrivals,
      listener,
      reach,
      source,
      early,
      bass: read(),
      separation: read(),
      curve: grid?.slice()
    }
  }

  function echo(m, bpm = 0) {
    set('echo', m)
    const at = api.echo(bpm) / 8
    return [values[at], values[at + 1], values[at + 2], values.slice(at + 4, at + values[at + 3])]
  }

  function spectrum(points, t, out, partial) {
    const common = typeof t === 'number' && framesAt(points, t)
    const count = partial == null ? points[0].levels.length : 1
    for (let k = 0; k < count; k++) {
      const i = partial ?? k
      const [a, b, u] = common || framesAt(points, t[i])
      const at = api.blend(a.levels[i], a.phases[i], b.levels[i], b.phases[i], u) / 8
      out[2 * k] = values[at]
      out[2 * k + 1] = values[at + 1]
    }
    return out
  }

  return {
    liveSpectrum(samples, rate) {
      const address = api.trace_data(samples.length)
      if (!address) throw Error('Spectrum window too large')
      const data = new Float32Array(buffer, address, samples.length)
      data.set(samples)
      const size = api.trace_spectrum(samples.length, rate)
      const trace = (i) => data.slice(i * size, (i + 1) * size)
      return { input: trace(0), output: trace(1), inputHz: trace(2), outputHz: trace(3) }
    },
    combCurve(m, first, count, stride = 1) {
      set('table', m)
      const ptr = api.comb_curve(first, stride, count)
      if (!ptr) throw Error('Too many comb frequencies')
      return new Float32Array(buffer, ptr, 2 * count)
    },
    peakCurve(m, pitch, ratios, band = false) {
      if (ratios.length > waveLimit) throw Error('Too many peak frequencies')
      const grid = new Float32Array(buffer, api.plot_grid(), ratios.length)
      grid.set(ratios)
      if (!api.peak_curve(set(m.kind, m), pitch, ratios.length, band))
        throw Error('Invalid source peak')
      return grid
    },
    warpCycle(m, hz, rate, field = 'warp') {
      const rows = waveData({ ...m, unison: 1, groupClock: followScan })
      set('table', m)
      const ptr = api.warped_cycle(nodeNumber(m.id), rows, hz, rate, waveSamples, field === 'pull')
      bind()
      if (!ptr) throw Error('Invalid phase warp')
      const data = new Float32Array(buffer, ptr, 2 * waveSamples + 2)
      return {
        after: data.subarray(0, waveSamples),
        before: data.subarray(waveSamples, 2 * waveSamples),
        depth: data[2 * waveSamples],
        travel: data[2 * waveSamples + 1]
      }
    },
    waveform: (frame) => sourcePlot(frame, waveView[frame.layer] ?? waveView.trace),
    stereoWave: (frame) => sourcePlot(frame, waveView.stereo),
    sourceSpectrum: (frame) => sourcePlot(frame, waveView.spectrum),
    captureWave: (frame) => sourcePlot(frame, waveView.capture),
    blendCycle,
    cycleSpectrum(samples) {
      writeCycle(0, { at: 0, samples })
      const ptr = api.wave_spectrum()
      bind()
      return new Float32Array(buffer, ptr, samples.length)
    },
    cycleFromSpectrum(bins) {
      const size = bins.length
      const ptr = api.wave_coefficients(size)
      bind()
      if (!ptr) throw Error('Invalid spectrum size')
      new Float32Array(buffer, ptr, size).set(bins)
      const wave = api.wave_synthesize()
      bind()
      return new Float32Array(buffer, wave, size)
    },
    orbit(m, frame, played, rate) {
      set('take', m)
      const { samples } = frame
      const at = api.orbit_bounds(samples.length, frame.rate, played) / 8
      const centre = values[at],
        radius = values[at + 1],
        hz = values[at + 2]

      // copy just the traversed samples and the neighbours used for interpolation.
      const last = samples.length - 1
      const lo = Math.max(0, Math.floor(last * (centre - Math.abs(radius))) - 1)
      const hi = Math.min(last, Math.ceil(last * (centre + Math.abs(radius))) + 1)
      writeCut(samples.subarray(lo, hi + 1), 2)
      const length = waveSamples - 1
      const ptr = api.sampled_orbit(
        (centre * last - lo) / (hi - lo),
        (radius * last) / (hi - lo),
        hz,
        rate,
        length
      )
      if (!ptr) throw Error('Invalid sample rate')
      const cycle = new Float32Array(buffer, ptr, length + 1)
      cycle[length] = cycle[0]
      return { centre, radius, hz, cycle }
    },
    period(samples, size = limits.cycleSamples) {
      writeCut(samples)
      const wave = api.sampled_cycle(size)
      bind()
      if (!wave) throw Error('Invalid wavetable cycle')
      return new Float32Array(buffer, wave, size)
    },
    cycleError(samples, period) {
      writeCut(samples)
      return api.cycle_error(period)
    },
    cycleWindow(samples, first, period, size = limits.cycleSamples) {
      writeCut(samples)
      const ptr = api.cycle_window(first, period, size)
      bind()
      if (!ptr) throw Error('Choose a longer cycle')
      return new Float32Array(buffer, ptr, size).slice()
    },
    followCut(samples, rate, settings, stride = 1) {
      if (!(rate > 0 && Number.isInteger(stride) && stride > 0)) throw Error('Invalid timing')
      writeCut(samples)
      set('follower', settings)
      const ptr = api.sampled_motion(rate, stride)
      return new Float32Array(buffer, ptr, Math.ceil(samples.length / stride)).slice()
    },
    imprint(samples, rate, release) {
      writeCut(samples)
      const start = api.sampled_tone(rate, release) / 8
      return {
        level: values[start],
        source: values.slice(start + 1, start + 1 + imprintBands.length)
      }
    },
    waveSamples,
    triangleBend: (wave, warp) => api.triangle_bend(wave, warp),
    levels,
    transfer,
    filterCurve,
    riseLimit: (hz, lift, rate) => api.rise_limit(hz / rate, lift) * rate,
    filterStage,
    eqCurve,
    phaserCurve,
    repeatEdges(m, count = m.length) {
      bind()
      set('repeat', m)
      const edges = new Float32Array(buffer, api.plot_grid(), count + 1)
      for (let i = 0; i <= count; i++) edges[i] = m.grid[i % m.length].offset ?? 0
      api.repeat_grid_times(count)
      return edges.slice()
    },
    combGrid(m, key, rate, tap = false) {
      bind()
      set('comb', m)
      const n = api.comb_grid(key, rate, tap)
      return new Float32Array(buffer, api.plot_grid(), n).slice()
    },
    phaserGrid(m, rate = 48000) {
      bind()
      const split = m.kind === 'parallel'
      set(split ? m.kind : 'phaser', m)
      const at = api.phaser_grid(rate, split) / 8
      return Array.from(values.subarray(at + 1, at + 1 + values[at]))
    },
    filterReference,
    echo,
    trails(m, rate, bpm) {
      set('trails', m)
      const at = api.trails(rate, bpm) / 8
      return { spacing: values[at], edges: values.slice(at + 1, at + 2 + trailBands.length) }
    },
    diffusion(m, bins, rate = 48000) {
      set('diffuser', m)
      const at = api.diffusion(rate, bins)
      if (!at) throw Error('Invalid diffusion preview')
      bind()
      return new Float32Array(buffer, at, 2 * bins).slice()
    },
    shifts(m) {
      set('shifter', m)
      const at = api.shifts() / 8
      return [values[at], values[at + 1]]
    },
    chorus,
    room,
    spectrum,
    hz: api.hz,
    keyRatio: api.key_ratio,
    db: api.gain,
    sin: api.sine,
    frac: api.frac,
    damping: (v, fullCut) => api.damping(v, fullCut),
    ampTouch: api.amp_touch,
    glideKey: api.glide_key,
    touch: (v, curve, floor = defs.main.floor.initial) => api.touch(v, curve, floor),
    grainPeak: api.grain_peak,
    follow(m, seconds, bpm = 120) {
      bind()
      const kind = set(m.kind ?? 'follower', m)
      const n = 256
      const pair = new Float32Array(buffer, api.follow(kind, n, seconds, bpm), 2 * n)
      return { input: pair.subarray(0, n), output: pair.subarray(n) }
    },
    compression(m, low, high) {
      bind()
      set('compressor', m)
      const count = 121
      return new Float32Array(buffer, api.compression(count, low, high), count)
    },
    transistorCurve(m, span) {
      bind()
      set('transistor', m)
      const count = 97
      return new Float32Array(buffer, api.transistor_curve(count, span), count)
    },
    transistorPeak(m, loss) {
      bind()
      set('transistor', m)
      return api.transistor_peak(loss)
    },
    driveScale(m) {
      bind()
      set('drive', m)
      return api.drive_scale()
    },
    drive(m, peak = 0, span = 1) {
      bind()
      set('drive', m)
      return new Float32Array(buffer, api.drive(waveSamples, peak, span), waveSamples)
    },
    gate: (length, release, held, onset, duration = defs.amp.duration.initial) =>
      api.gate_length(length, release, held, onset, duration),
    protect: api.protect,
    stepTime: api.step_time,
    resonances,
    touchProfile(mode, index, count = 241) {
      return surfaceProfile({ mode }, index, count, false, false)
    },
    strikeProfile(m, index, count = 241, partner = false) {
      return surfaceProfile(m, index, count, true, partner)
    },
    bowMap(m, key, rate, count = 33) {
      bind()
      set('bow', m)
      const at = api.bow_map(key, rate, count) / 8
      return at ? values.slice(at, at + count) : null
    },
    wirePositions(m) {
      bind()
      set('snare', m)
      const at = api.wire_positions() / 8
      return values.slice(at, at + 2 * limits.strands)
    },
    stringModes(m, key, rate, count) {
      bind()
      set('string', m)
      return modeList(api.string_modes(key, rate, count), count)
    },
    contourPosition: api.contour_position,
    traceContour,
    tuned: (node, reference) => api.tuned(set(node.kind, node), reference),
    formant(m, frequency, rate) {
      set('formant', m)
      const at = api.formant(frequency, rate) / 8
      if (!at) throw Error('Invalid formant pitch or sample rate')
      return {
        hz: values[at],
        centre: values[at + 1],
        bandwidth: values[at + 2],
        fundamental: values[at + 3],
        first: values[at + 4],
        stride: values[at + 5],
        levels: values.slice(at + 7, at + 7 + values[at + 6])
      }
    },
    unison,
    partStack,
    stackWaves,
    unisonSpacing: api.unison_spacing,
    unisonLean: api.unison_lean,
    clockTime: (seq, e, bpm = seq.bpm) => api.onset(bpm, seq.swing, e.step, e.offset),

    combTime: api.comb_time,
    combFeedback: api.comb_feedback,
    filterPitches(m, key = 60, rate = 48000) {
      const start = api.filter_pitches(set(m.kind, m), key, rate) / 8
      if (!start) throw Error('Invalid filter')
      if (m.kind === 'parallel') return { cutoff: values[start], width: values[start + 1] }
      if (m.kind === 'mesh')
        return { cutoff: values[start], lines: Array.from(values.subarray(start, start + 4)) }
      const tuning = { cutoff: values[start], second: values[start + 1], ring: values[start + 2] }
      if (m.kind === 'comb') tuning.decay = values[start + 4]
      if (values[start + 3]) tuning.dip = values[start + 3]
      return tuning
    },
    ladderTapAt(m, hz, key = 60, rate = 48000) {
      return api.ladder_tap_at(set(m.kind, m), key, rate, hz)
    },
    contact(m, point, key = 60, duration = 100, rate = 48000) {
      bind()
      set('contact', m)
      writeContact(point, 0)
      const start = api.contact_curve(key, duration, rate) / 8
      const [steps, at, rise, decay, sweep, width, level, time] = values.subarray(start, start + 8)
      const samples = values.slice(start + 8, start + 8 + 3 * (steps + 1))
      return { at, rise, decay, sweep, width, level, time, steps, samples }
    },
    contactWave(points, { seed, texture }, ms, mask = 0, rate = 48000) {
      bind()
      set('contact', { seed, texture })
      const count = writeContacts(points)
      const samples = Math.ceil(ms * rate * 0.001)
      const ptr = api.contact_wave(count, mask, samples, rate)
      if (!ptr) throw Error('Invalid contact preview')
      bind()
      return new Float32Array(buffer, ptr, samples).slice()
    },
    ridgePosition({ at, place = 0 }, last) {
      return api.ridge_position(at, last, place)
    },
    playsHit(number, { first, every, hitMask = 1 }) {
      return !!api.plays_hit(number, Math.round(first), Math.round(every), hitMask)
    },
    shiftedStep: api.shifted_step,
    dustImpacts(m, first, count) {
      bind()
      set('dust', m)
      const ptr = api.dust_impacts(first, count)
      if (!ptr) throw Error('Invalid impact count')
      const data = new Float64Array(buffer, ptr, 1 + count * 2)
      return { offset: data[0], impacts: data.subarray(1) }
    },
    fieldRelief(seed, ridges, time, rate) {
      bind()
      return new Float32Array(buffer, api.field_relief(seed, ridges, time, rate), 360)
    },
    partialAir: api.partial_air_power,
    partialTaper: api.partial_taper,
    retention: api.partial_retention,
    partials(m, key = 60, t) {
      bind()
      set('bank', m)
      const { offsets, group } = m.partials
      const n = offsets.length
      new Float64Array(buffer, api.partial_offsets(), limits.partials).set(offsets)
      new Uint8Array(buffer, api.partial_group(), limits.partials).set(group)
      const moving = t != null && m.partials.points.length > 1
      const pos = api.overtones(key, n, t ?? -1, moving)
      if (!pos) throw Error('Invalid partial count')
      const view = new Float64Array(buffer, pos, 6 + (t == null ? 3 : 4) * n)
      const [fundamental, transpose, gain, centre, radius, scale] = view
      const ratios = view.slice(6, 6 + n)
      const weights = view.slice(6 + n, 6 + 2 * n)
      const pans = view.slice(6 + 2 * n, 6 + 3 * n)
      const times = t == null ? undefined : view.slice(6 + 3 * n)
      return {
        fundamental,
        transpose,
        gain,
        centre,
        radius,
        scale,
        ratios,
        weights,
        pans,
        times,
        life: m.life,
        air: m.air,
        airWidth: m.airWidth
      }
    },
    duration(p, m, bpm = p.seq.bpm) {
      set('lfo', m)
      return api.period(bpm)
    },
    lfo(m, phase) {
      set('lfo', m)
      return api.lfo(phase)
    },
    traceEnvelope(m, plot) {
      set('env', m)
      return plot(api.envelope)
    },
    mapValue(m, x) {
      set('map', m)
      return api.map_value(x)
    },
    combine(m) {
      set('combine', m)
      return api.combination()
    },
    response(m, x, via = 1, bipolar = false) {
      set('route', m)
      return api.response(x, m.via ? via : 1, bipolar)
    },
    modulate(kind, key, base, amount) {
      const port = patchFields[kind].indexOf(key)
      if (port < 0) throw Error('Unknown modulation target')
      return api.modulate(kinds.indexOf(kind), port, base, amount)
    },
    zone(m, key, velocity) {
      set('part', m)
      return api.zone(key ?? -1, velocity ?? -1)
    }
  }
}
