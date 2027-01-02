'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, engine, math } = require('./setup.cjs')
const { sourceTrace } = require('../../src/editor/modules/source_trace.js')
const { canvas } = require('../../src/editor/fabric/plot.js')
const { addEvent, addMod, addSource } = require('../../src/editor/model/compose.js')
const { create } = require('../../src/editor/model/create.js')
const { wireBetween } = require('../../src/editor/model/oscillators.js')
const { Session } = require('../../src/editor/model/session.js')
const { envelopeTimes, scaledTime, partClock } = require('../../src/editor/model/timing.js')
const { defs, limits, waveStops } = require('../../src/knf/patch/catalog.js')

test('held oscillator plots reuse their drawing until the sound or reference gain changes', () => {
  let renders = 0
  const read = sourceTrace(() => ++renders)
  const cycles = { rows: [] }
  const frame = (amount = 4) => ({
    rate: 48000,
    key: 60,
    duration: 100,
    scale: 0.3,
    tone: { kind: 'osc', shape: 12 },
    inputs: [{ kind: 'table', cycles, amount }]
  })
  assert.equal(read(frame(), true), 1)
  assert.equal(read(frame()), 1)
  assert.equal(read(frame(5)), 2)
  assert.equal(read({ ...frame(5), key: 61 }), 3)
  assert.equal(read({ ...frame(5), key: 61, scale: 0.25 }), 4)
  cycles.rows.push([])
  assert.equal(read({ ...frame(5), key: 61, scale: 0.25 }, true), 5)
  assert.equal(read({ ...frame(5), key: 61, scale: 0.25 }), 5)

  const driven = (gain) => {
    const input = frame()
    input.inputs[0].modFx = [{ kind: 'drive', gain }]
    return input
  }
  assert.equal(read(driven(6)), 6)
  assert.equal(read(driven(6)), 6)
  assert.equal(read(driven(9)), 7)
  assert.equal(read(frame()), 8)
})

test('repeated meter frames leave an unchanged path and legend untouched', (t) => {
  const legend = {}
  const path = {}
  const surface = { append() {}, setAttribute() {}, querySelector: () => legend }
  const trace = {
    getAttribute: (key) => path[key],
    setAttribute: (key, value) => (path[key] = value)
  }
  globalThis.document = {
    createElement: () => surface,
    createElementNS: (_, tag) => (tag === 'path' ? trace : surface)
  }
  t.after(() => delete globalThis.document)

  const plot = canvas('Filter')
  const line = plot.trace()
  function paint(d, text) {
    line(d)
    plot.text(text)
    assert.equal(path.d, d)
    assert.equal(legend.textContent, text)
  }
  paint('M0 1', '440 Hz')
  paint('M0 2', '880 Hz')

  Object.freeze(path)
  Object.freeze(legend)
  paint('M0 2', '880 Hz')
})

test('the envelope previews only a divergent path and clears it after release', () => {
  const { envelopeTrail } = require('../../src/editor/modules/envelope/trail.js')
  const lines = {}
  const plot = {
    svg: { insertBefore() {} },
    trace(name) {
      const draw = (path) => (lines[name] = path)
      draw.element = { style: {}, getAttribute: () => lines[name] }
      return draw
    }
  }

  const base = plot.trace('main-line')
  base('M0 0L360 20')
  let samples = 0
  const outline = (shape, gate) => {
    samples++
    return 'M0 0L' + gate * 360 + ' ' + shape.s
  }
  const show = envelopeTrail(plot, base, outline, () => {})
  const play = (x, s, gate) => show({ x, shape: { s }, gate })
  play(0.1, 20, 1)
  assert.equal(lines['envelope-guide'], '')
  play(0.2, 40, 1)
  play(0.3, 40, 1)
  assert.equal(samples, 2)
  assert.equal(lines['envelope-guide'], 'M0 0L360 40')
  play(0.4, 40, 0.3)
  assert.equal(lines['played-envelope'], 'M0 0L108 40')
  assert.equal(lines['envelope-guide'], lines['played-envelope'])
  show(null)
  assert.equal(lines['envelope-guide'], '')
  assert.equal(lines['played-envelope'], '')
  assert.equal(lines['main-line'], 'M0 0L360 20')
})

test('the step display, a held LFO and the first rendered frame agree under swing', () => {
  const rate = 48000
  const patch = library.get('init').open().patch
  Object.assign(patch.seq, { events: [], bpm: 120, swing: 32 })
  const hit = addEvent(patch, 1, { key: 48, v: 100, offset: -12, hold: 1 })
  const lfo = addMod(patch, 'lfo', 'Pulse', { clock: 2, rate: 1.43, phase: 33 })
  const player = engine(rate)
  player.message({ type: 'program', patch })
  player.message({ type: 'loop', play: true })

  const time = math.clockTime(patch.seq, hit)
  const silent = Math.round(rate * time)
  assert.equal(silent, 7200)
  const left = new Float32Array(silent)
  player.render(left, new Float32Array(silent))
  assert.ok(left.every((v) => v === 0))
  assert.equal(player.info().count, 0)

  player.render(new Float32Array(1), new Float32Array(1))
  const state = player.info()
  assert.equal(state.count, 1)
  const phase = time / math.duration(patch, lfo)
  assert.ok(Math.abs(state.x[lfo.id] - math.lfo(lfo, phase)) < 1e-10)
})

test('plot queries stay independent of a sounding instrument', () => {
  const patch = library.get('bass').open().patch
  const players = [engine(48000), engine(48000)]
  for (const player of players) {
    player.message({ type: 'program', patch })
    player.message({ type: 'on', id: 'held', key: 41, v: 97 })
    player.render(new Float32Array(127), new Float32Array(127))
  }
  function render(player) {
    const left = new Float32Array(1900)
    player.render(left, new Float32Array(left.length))
    return left
  }
  const expected = render(players[0])
  assert.ok(expected.some((x) => x !== 0))
  const plots = new Set()
  for (const kind of ['osc', 'pulse', 'noise']) {
    const m = create(kind, 'n1')
    const choices = kind === 'osc' ? 'shape' : kind === 'noise' ? 'color' : null
    const count =
      kind === 'osc' ? waveStops.length : kind === 'noise' ? defs.noise.color.options.length : 1
    for (let i = 0; i < count; i++) {
      if (choices) m[choices] = i
      const wave = math.waveform({ tone: m, rate: 48000 }).samples
      assert.ok(wave.every(Number.isFinite))
      assert.ok(wave.some((x) => Math.abs(x) > 0.01))
      plots.add(wave.join(','))
    }
  }
  assert.equal(plots.size, waveStops.length + defs.noise.color.options.length + 1)
  assert.deepEqual(render(players[1]), expected)
})

test('source peaks measure the tuned note and keep a fixed gain scale through cancellation', () => {
  const osc = create('osc', 'n1', 'Wave', { shape: 0, width: 0 })
  for (const rate of [44100, 48000, 96000]) {
    for (const key of [12, 33, 60, 81, 108]) {
      const { hz, peaks } = math.sourceSpectrum({ tone: osc, rate, key })
      assert.equal(peaks.length, 2)
      assert.equal(hz, math.hz(key))
      assert.ok(Math.abs(peaks[0] / hz - 1) < 0.002)
      assert.ok(Math.abs(peaks[1]) < 0.05)
    }
  }

  const saw = { ...osc, shape: 2, skew: 50 }
  const reference = math.sourceSpectrum({ tone: saw, rate: 48000, key: 69 }).peaks.slice()
  const { peaks } = math.sourceSpectrum({
    tone: { ...saw, pulseMix: -100, duty: 50 },
    rate: 48000,
    key: 69
  })
  assert.ok(Math.abs(reference[0] - 440) < 1)
  assert.ok(Math.abs(peaks[0] - 880) < 1)
  assert.ok(Math.abs(peaks[1] - reference[3]) < 0.05)
  assert.ok(Math.abs(peaks[2] - 1760) < 1)
})

test('Peak follows each oscillator tuning and the plotted gain matches the played source', () => {
  for (const kind of ['osc', 'pulse', 'table']) {
    const tone = create(kind, 'n1', 'Lead', { ratio: 2, peakRatio: 1 })
    for (const gain of [-12, 9]) {
      const dry = math.sourceSpectrum({ tone, rate: 48000, key: 69 }).peaks[1]
      const wet = { ...tone, peakGain: gain }
      const { hz, peaks } = math.sourceSpectrum({ tone: wet, rate: 48000, key: 69 })
      assert.equal(hz, 880)
      assert.ok(Math.abs(peaks[1] - dry - gain) < 0.18)
      const curve = math.peakCurve(wet, hz / 48000, [1, 2, 3])
      assert.equal(curve[0], gain)
      assert.ok(Math.abs(curve[2]) < Math.abs(curve[1]))
      const band = math.peakCurve(wet, hz / 48000, [1, 2, 3], true)
      assert.ok(Math.abs(band[0] - 10 ** (gain / 20)) < 1e-6)
      assert.ok(band[0] > band[1] && band[1] > band[2])
    }
  }

  const cut = create('osc', 'n1', 'Cut', {
    shape: 0,
    peakRatio: 1,
    peakGain: -36,
    peakWidth: 0.125
  })
  const fundamental = math.sourceSpectrum({ tone: { ...cut, peakGain: 0 }, rate: 48000, key: 69 })
    .peaks[1]
  const { peaks } = math.sourceSpectrum({ tone: cut, rate: 48000, key: 69 })
  assert.ok(Math.abs(peaks[1] - fundamental + 36) < 0.25)
})

test('a linked spectrum shows the sum and difference even when the carrier fader is closed', () => {
  const carrier = create('osc', 'n1', 'Sine', { shape: 0, width: 0, level: 0 })
  const mod = create('osc', 'n2', 'Ring', { shape: 0, width: 0, ratio: 3 })
  const wire = create('wire', 'n3', '', {
    from: mod.id,
    to: carrier.id,
    link: defs.wire.link.options.indexOf('Ring mod'),
    depth: 20
  })
  const { peaks } = math.sourceSpectrum({
    tone: carrier,
    rate: 48000,
    inputs: [mod, wire],
    key: 69
  })
  assert.equal(peaks.length, 6)
  assert.ok(Math.abs(peaks[2] - 880) < 1)
  assert.ok(Math.abs(peaks[4] - 1760) < 1)
  for (const db of [peaks[3], peaks[5]]) assert.ok(Math.abs(db + 20) < 0.05)

  const boosted = { ...mod, level: 0, peakRatio: 1, peakGain: 6 }
  const wet = math.sourceSpectrum({
    tone: carrier,
    rate: 48000,
    inputs: [boosted, wire],
    key: 69
  }).peaks
  for (const db of [wet[3], wet[5]]) assert.ok(Math.abs(db + 14) < 0.05)

  for (const kind of ['table', 'pulse']) {
    const model = create(kind, 'n1', 'Wave', { ratio: 2 })
    const result = math.sourceSpectrum({ tone: model, rate: 48000, key: 69 })
    assert.equal(result.hz, 880)
    assert.ok(Math.abs(result.peaks[0] - 880) < 1)
  }
})

test('connected waves share two key periods even when only part of a bass cycle fits the usual trace', () => {
  const bar = create('osc', 'n1', 'Bar', { shape: 0, width: 0 })
  const tine = create('osc', 'n2', 'Tine', { shape: 0, width: 0, ratio: 3 })
  const rate = 48000
  for (const key of [33, 45, 69, 81]) {
    const pitch = math.hz(key)
    const view = math.waveform({ tone: bar, rate, key, periods: 2 })
    assert.equal(view.span, (2 * rate) / pitch)
    const { samples, span } = math.waveform({ tone: tine, rate, key, periods: 2 })
    assert.equal(view.span, span)
    assert.equal(samples.length, Math.ceil(span) + 1)
    // the ratio stays visible even as the window gets shorter.
    let peaks = 0
    for (let i = 1; i < samples.length; i++) if (samples[i - 1] >= 0 && samples[i] < 0) peaks++
    assert.equal(peaks, 6)
  }
})

test('indexed FM follows the tuned driver while linear FM holds its deviation in Hz', () => {
  const wave = create('osc', 'n1', 'Carrier', { shape: 0, width: 32, ratio: 1.5 })
  const mod = create('osc', 'n2', 'Driver', { shape: 0, width: 0, ratio: 2 })
  const wire = create('wire', 'n3', '', { from: mod.id, to: wave.id })
  mod.follows = wave.id
  const play = (key, link, depth) =>
    math
      .waveform({ tone: wave, rate: 48000, inputs: [mod, { ...wire, link, depth }], key })
      .samples.slice()

  // at A2 the driver is 3 × 110 Hz. keep the same index one octave up.
  const indexed = defs.wire.link.options.indexOf('Indexed FM')
  const hz = defs.wire.link.options.indexOf('Linear FM')
  assert.deepEqual(play(45, indexed, 12.5), play(45, hz, 20))
  assert.deepEqual(play(57, indexed, 12.5), play(57, hz, 40))
  assert.notDeepEqual(play(57, indexed, 12.5), play(57, hz, 20))
})

test('a coupled preview follows the same drivers, pulse drift and pitch as the player', () => {
  const patch = library.get('init').open().patch
  const layer = patch.parts[0]
  const [carrier] = layer.sources
  Object.assign(layer.amp, { s: 100, a: 0.1, duration: 160 })
  const driver = addSource(patch, layer, 'osc', { ratio: 1.73, shape: 0 }, carrier, { depth: 72 })
  const wire = wireBetween(layer, driver, carrier)
  const drawing = addSource(patch, layer, 'wave', { pitch: 8 }, driver, { depth: 34, link: 2 })
  const spikes = addSource(patch, layer, 'pulse', { density: 5, bend: 70, pitch: -4 }, carrier, {
    depth: 22,
    link: 1
  })
  const key = 47
  const rate = 44100
  const inputs = [driver, drawing, spikes, ...layer.wires]
  const preview = () =>
    math
      .waveform({ tone: carrier, rate, inputs, key, duration: layer.amp.duration })
      .samples.slice()
  const naked = math.waveform({ tone: carrier, rate, key }).samples.slice()
  const peak = (buffer) => Math.max(...buffer.map(Math.abs))

  for (let mode = 0; mode < defs.wire.link.options.length; mode++) {
    wire.link = mode
    const expected = preview()
    assert.notDeepEqual(expected, naked)
    driver.level = 100
    assert.deepEqual(preview(), expected)
    driver.level = 0

    const player = engine(rate)
    player.message({ type: 'program', patch })
    player.message({ type: 'listen', id: carrier.id })
    player.message({ type: 'on', id: 'held', key, v: 127 })
    const left = new Float32Array(math.waveSamples)
    player.render(left, new Float32Array(left.length))

    // the source probe carries the amp envelope. compare shape after attack at unity sustain.
    const begin = Math.ceil((layer.amp.a * layer.amp.duration * 0.01 * rate) / 1000)
    const gain = peak(left.subarray(begin)) / peak(expected.subarray(begin))
    assert.ok(gain > 0)
    assert.ok(left.every((x, i) => i < begin || Math.abs(x - expected[i] * gain) < 1e-7))
  }

  wire.depth = 0
  spikes.on = 0
  assert.deepEqual(preview(), naked)
})

test('the inspector handles a full chain and recovers from an invalid connection', () => {
  const carrier = create('pulse', 'n1')
  const preview = () => math.waveform({ tone: carrier, rate: 48000 }).samples.slice()
  const before = preview()
  const chain = []
  let dest = carrier
  for (let i = 1; i < limits.chain; i++) {
    const source = create('wave', 'n' + (i + 1))
    const wire = create('wire', 'n' + (limits.chain + i), '', { from: source.id, to: dest.id })
    chain.push(wire, source)
    dest = source
  }
  const spectrum = math.levels(dest).slice()
  const full = math.waveform({ tone: carrier, rate: 48000, inputs: chain }).samples.slice()
  assert.ok(full.every(Number.isFinite))
  assert.deepEqual(
    math.waveform({ tone: carrier, rate: 48000, inputs: chain.toReversed() }).samples,
    full
  )
  assert.deepEqual(math.levels(dest), spectrum)

  chain[0].to = dest.id
  assert.throws(() => math.waveform({ tone: carrier, rate: 48000, inputs: chain }).samples)
  assert.deepEqual(preview(), before)
})

test('an eased attack releases from the played level with its own curvature', () => {
  const env = { a: 100, d: 100, s: 50, r: 80, curve: -40, releaseBend: 0 }
  const at = (t, gate, extra = {}) =>
    math.traceEnvelope({ ...env, ...extra }, (sample) => sample(t, gate))
  assert.equal(at(25, 100), 0.25)
  assert.ok(at(25, 100, { attackBend: 47 }) > 0.5)
  assert.ok(at(70, 100, { attackBend: -47 }) < 0.5)
  const quarter = at(25, 25, { ease: 100 })
  assert.equal(quarter, 0.15625)
  assert.equal(at(65, 25, { ease: 100 }), quarter / 2)
  assert.equal(at(65, 25, { ease: 100, curve: 80 }), quarter / 2)
  assert.ok(at(65, 25, { ease: 100, releaseBend: -60 }) < quarter / 2)
  assert.equal(at(150, 300), at(150, 300, { releaseBend: 70 }))
  assert.equal(at(105, 25, { ease: 100, releaseBend: 70 }), 0)
})

test('the ruler, the envelope head and the spectrum use one part clock', () => {
  const session = new Session(library.get('init').open().patch)
  const layer = session.p.parts[0]
  const amp = layer.amp
  const travel = addSource(session.p, layer, 'bank', { time: 240, clock: 0 })
  const pulse = addSource(session.p, layer, 'pulse')
  session.index()
  Object.assign(amp, { wait: 20, length: 240, a: 12, d: 70, s: 54, r: 30, duration: 175 })

  const time = () => envelopeTimes(amp, (k) => session.val(amp, k), 180)
  const played = time()
  assert.equal(played.wait, 20)
  assert.equal(played.a, 21)
  assert.equal(played.d, 122.5)
  assert.equal(played.r, 52.5)
  assert.equal(played.gate, 440)
  const clock = (age, gate) => partClock(age, gate, amp.wait, amp.duration)
  assert.deepEqual(clock(41, null), { age: 12, gate: null })
  assert.deepEqual(clock(475, played.gate), { age: 260, gate: 240 })
  assert.equal(scaledTime(session, amp, 'wait'), 1)
  assert.equal(scaledTime(session, amp, 'r'), 1.75)
  assert.equal(scaledTime(session, amp, 's'), 1)
  assert.equal(scaledTime(session, pulse, 'motion'), 1.75)
  assert.equal(scaledTime(session, travel, 'time') * travel.time, played.gate - played.wait)

  travel.clock = 1
  amp.length = 0
  assert.equal(time().gate, 180)
  assert.equal(scaledTime(session, travel, 'time'), 1)
  assert.equal(scaledTime(session, travel, 'seek'), 1)
  const mod = create('env', 'n11')
  assert.equal(envelopeTimes(mod, (k) => mod[k], 180).d, mod.d)
})

test('chorus shows the actual sweeps on a fixed ruler across modes', () => {
  const m = create('chorus', 'n7', 'Swirl', { type: 0, time: 9, depth: 2, spread: 100 })
  const single = math.chorus(m, 0)
  assert.equal(single.taps.length, 1)
  assert.deepEqual(single.taps[0], { start: 9, end: 13, left: 9, right: 13 })
  m.type = 1
  m.spread = 0
  m.time = defs.chorus.time.max
  m.depth = defs.chorus.depth.max
  for (const phase of [0, 0.19, 0.42, 0.67, 0.96]) {
    const { limit, taps } = math.chorus(m, phase)
    assert.equal(taps.length, 3)
    assert.equal(limit, single.limit)
    assert.equal(taps.at(-1).end, limit)
    for (const { start, end, left, right } of taps) {
      assert.equal(left, right)
      assert.ok(left >= start && left <= end)
    }
  }
})

test('the six Chorus taps move in opposing pairs over a longer cycle', () => {
  const m = create('chorus', 'n7', 'Strings', { type: 2, time: 0.5, depth: 8, spread: 100 })
  const taps = (phase) => math.chorus(m, phase).taps
  assert.equal(taps(0).length, 6)
  assert.notDeepEqual(taps(0), taps(1))
  const first = taps(0)
  for (const phase of [0, 0.23, 1, 2.74, 71.5, 128]) {
    const sweep = taps(phase)
    for (const side of ['left', 'right']) {
      for (const [i, tap] of sweep.entries()) {
        assert.ok(tap[side] >= tap.start && tap[side] <= tap.end)
        const other = sweep[(i + 3) % sweep.length]
        const centre = (t) => (t.start + t.end) / 2
        assert.ok(Math.abs(tap[side] + other[side] - centre(tap) - centre(other)) < 1e-10)
        if (phase === 128) assert.ok(Math.abs(tap[side] - first[i][side]) < 1e-9)
      }
    }
  }
  m.spread = 0
  assert.ok(taps(3.12).every((tap) => tap.left === tap.right))
})
