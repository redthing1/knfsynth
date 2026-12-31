'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, math, renderNote } = require('./setup.cjs')
const { play } = require('./support/stereo.cjs')
const {
  cutTake,
  cutView,
  fileTake,
  hearTake,
  takeRange,
  takePart,
  takeTrials,
  previewCapture,
  ringPart,
  takeTargets,
  addConvolver,
  addTapDelay,
  fieldPart,
  tablePart,
  partialPart,
  bodyPart,
  replaceMaterial,
  selectedCut
} = require('../../src/editor/model/capture.js')
const { fieldBands } = require('../../src/editor/model/bank.js')
const { extractTable } = require('../../src/editor/model/extract.js')
const { media } = require('../../src/editor/model/material.js')
const { addPad, addPart, insert } = require('../../src/editor/model/compose.js')
const { build, create } = require('../../src/editor/model/create.js')
const { Session } = require('../../src/editor/model/session.js')
const { grainRead, orbitRead } = require('../../src/knf/patch/catalog.js')

test('A cut becomes timed taps without adding a recording or changing the rest of a delay', () => {
  const rate = 48000
  const samples = new Float32Array(rate * 0.5)
  for (const [i, gain] of [
    [48, 0.8],
    [4896, 0.32],
    [16512, 1]
  ])
    samples[i] = gain
  const take = { samples, rate }
  for (const name of ['init', 'metro']) {
    const s = new Session(library.get(name).open().patch)
    const before = media.frames.size
    const trial = takeTrials(s)
    const add = (s, take) => addTapDelay(s, take, 120)
    const heard = trial.hear(take, add)
    const m = s.edit('Add Delay', () => add(s, take))
    assert.deepEqual(s.p, heard.patch)
    assert.equal(m.time, 500)
    assert.equal(m.sync, 1)
    assert.equal(m.tapAt1, 20.4)
    assert.equal(m.tapAt2, 68.8)
    assert.ok(m.tapLevel1 < m.tapLevel8 && m.tapLevel8 < m.tapLevel2)
    assert.equal(m.tapLevel3, 0)
    Object.assign(m, { tapTune1: -5, tapPan1: 32, feedback: 63, time: 300 })
    const next = { ...take, samples: samples.slice(480) }
    const changed = trial.replace(next, m)
    replaceMaterial(s, m, next)
    assert.deepEqual(s.p, changed.patch)
    assert.equal(m.time, 300)
    assert.equal(m.tapLevel8, 0)
    assert.equal(m.tapTune1, -5)
    assert.equal(m.tapPan1, 32)
    assert.equal(m.feedback, 63)
    trial.release()
    assert.equal(media.frames.size, before)
    s.undo()
    assert.equal(s.byId.get(m.id).tapAt1, 20.4)
  }
})

test('Audio capture trims only the outside silence and opens Grains on sound', () => {
  const rate = 48000
  const samples = new Float32Array(rate)
  assert.throws(() => cutTake({ samples, rate }), /No sound/)
  samples[300] = 0.04
  for (let i = 36000; i < 38100; i++) samples[i] = 0.6 * Math.sin((i - 36000) * 0.07)
  const take = cutTake({ samples, rate }, 'Held', 48)
  assert.deepEqual(take.samples, samples.slice(252, 38148))
  const s = new Session(library.get('init').open().patch)
  const capture = (clock) => s.edit('Layer', () => takePart(s, take, clock)).sources[0]
  const scan = capture(grainRead)
  const orbit = capture(orbitRead)
  const single = capture()
  assert.equal(scan.root, 48)
  assert.equal(single.clock, 0)
  assert.equal(scan.clock, 3)
  assert.ok(scan.seek > 93 && scan.seek < 100)
  const file = media.pack(s.p)
  assert.equal(file.recordings.length, 1)
  assert.equal(single.asset.id, scan.asset.id)
  assert.equal(orbit.asset.id, scan.asset.id)
  assert.equal(orbit.seek, scan.seek)
  assert.equal(orbit.clock, orbitRead)
  assert.equal(s.owners.get(orbit.id).name, 'Orbit')
  const heard = play(media.open(file).patch, scan)(9600).samples
  assert.ok(heard.some((x) => Math.abs(x) > 0.05))
  s.undo()
  s.undo()
  s.undo()
  assert.equal(media.pack(s.p).recordings, undefined)
})

test('Opening audio preserves the full recording for a cut without adding it to the patch', () => {
  const size = media.rows.size
  const channels = [new Float32Array(4800), new Float32Array(4800)]
  channels[0][600] = 0.75
  channels[1][600] = -0.25
  const data = {
    sampleRate: 48000,
    numberOfChannels: 2,
    length: 4800,
    duration: 0.1,
    getChannelData: (i) => channels[i]
  }
  const take = fileTake({ data, title: 'Stick' })
  assert.equal(take.title, 'Stick')
  assert.equal(take.samples.length, 4800)
  assert.equal(take.samples[600], 0.25)
  assert.equal(take.peak, 0.25)
  assert.equal(media.rows.size, size)
})

test('A take can keep a precise rest, cross the boundaries and save only the cut', () => {
  const samples = new Float32Array(48001)
  samples[0] = 0.9
  samples.set([0.2, -0.5, 0.4], 30000)
  samples[48000] = 1
  const range = takeRange(cutTake({ samples, rate: 48000 }, 'Tap', 41))
  range.start = 5
  range.end = 45
  assert.equal(range.take, null)
  range.start = 75
  range.end = 25
  const take = range.take
  assert.equal(take, range.take)
  assert.equal(take.peak, 0.5)
  assert.equal(take.root, 41)
  assert.deepEqual(take.samples, samples.slice(12000, 36001).reverse())
  const s = new Session(library.get('init').open().patch)
  const player = s.edit('Layer', () => takePart(s, take, grainRead)).sources[0]
  const file = media.pack(s.p)
  assert.equal(file.recordings[0].pcm.length, 4 * take.samples.length)
  assert.equal(media.frames.get(player.asset.id).samples[5999], -0.5)
  range.start = 0
  range.end = 100
  assert.deepEqual(range.take.samples, samples)
})

test('A close-up keeps the same frames in either direction and at both ends', () => {
  const source = { samples: new Float32Array(480001), rate: 48000 }
  for (const [a, b] of [
    [0, 0.1],
    [60.7, 62.1],
    [98.6, 100]
  ]) {
    const view = cutView(source, a, b)
    assert.deepEqual(cutView(source, b, a), view)
    const { left, width, scale, first } = view
    assert.ok(left <= a && left + 100 * scale >= b - 1e-9 && scale < 0.02)
    for (const x of [a, b])
      assert.equal(first + Math.round(((x - left) * width) / (100 * scale)), Math.round(x * 4800))
  }
  assert.equal(cutView(source, 0, 100).scale, 1)
})

test('Hearing a take plays the cut at recorded speed in both instruments', () => {
  const samples = new Float32Array(96001).map((_, i) => (i < 48000 ? 0.4 : -0.4))
  const range = takeRange(cutTake({ samples, rate: 48000 }, 'Hold', 41))
  range.start = 75
  range.end = 25
  const preview = media.preview(range.source)
  assert.ok(!media.rows.has(preview.id))
  for (const device of ['Voice', 'Drum']) {
    const { patch, pad, duration } = hearTake(device, range, preview.id)
    assert.ok(duration > 1000 && duration < 1100)
    const file = media.pack(patch)
    assert.equal(file.recordings[0].pcm.length, samples.length * 4)
    const restored = media.open(file).patch.parts[0].sources[0]
    assert.notEqual(restored.asset.id, preview.id)
    assert.ok(media.rows.has(restored.asset.id))
    const heard = renderNote(patch, { keys: [pad?.key ?? 84], pad: pad?.id, frames: 63000 })
    assert.ok(heard[21000] < -0.1)
    assert.ok(heard[28000] > 0.1)
    assert.ok(Math.abs(heard[62000]) < 0.001)
  }
  preview.release()
  assert.ok(!media.rows.has(preview.id) && !media.frames.has(preview.id))
})

test('A new layer lifts a quiet return without changing the take or its replacement level', () => {
  const s = new Session(library.get('init').open().patch)
  const capture = (v) => cutTake({ samples: Float32Array.of(v, -v / 2), rate: 48000 }, 'Tail', 48)
  const take = capture(1 / 16)
  const sample = (m) => Array.from(media.frames.get(m.asset.id).samples)
  const layer = (take) => s.edit('Layer', () => takePart(s, take, grainRead)).sources[0]
  const m = layer(take)
  assert.deepEqual(sample(m), [0.5, -0.25])
  replaceMaterial(s, m, take)
  assert.deepEqual(sample(m), [1 / 16, -1 / 32])
  assert.deepEqual(sample(layer(capture(1 / 1024))), [1 / 64, -1 / 128])
  assert.deepEqual(sample(layer(capture(0.75))), [0.75, -0.375])
})

test('Printing a drum stroke shares the recording and leaves the other stroke alone', () => {
  const s = new Session(library.get('metro').open().patch)
  s.select(s.pad, 'B')
  const samples = new Float32Array(12000).fill(0.2)
  const take = cutTake({ samples, rate: 48000 }, 'Brush', 39)
  const b = s.edit('Layer', () => s.localize(takePart(s, take), s.pad))
  assert.equal(b.amp.length, 250)
  assert.equal(b.sources[0].track, 0)
  assert.equal(s.val(b, 'on'), 1)
  s.select(s.pad, 'A')
  assert.equal(s.val(b, 'on'), 0)
})

const tone = (rate, fn) => Float32Array.from({ length: rate / 3 }, (_, i) => fn(i / rate))
const sine = (hz, t) => Math.sin(2 * Math.PI * hz * t)

test('Hear a set of rings alone on the chosen stroke without editing the kit', () => {
  const s = new Session(library.get('metro').open().patch)
  s.select(s.pad, 'B')
  const before = structuredClone(s.p)
  const body = create('body', 'shell', 'Shell')
  const result = previewCapture(s, (trial) => ringPart(trial, body, s.padData.note))
  const [part] = result.parts
  assert.equal(result.parts.length, 1)
  assert.equal(part, result.patch.parts.at(-1))
  assert.equal(result.solo, part.id)
  assert.equal(result.scope, 'B')
  assert.equal(part.on, 0)
  assert.equal(result.patch.local[s.local][part.id + '.on'], 1)
  assert.deepEqual(s.p, before)
})

test('a cut can try a layer, an impulse and a drawing on a running kit without keeping audio', () => {
  const s = new Session(library.get('metro').open().patch)
  s.select(s.pad, 'B')
  const take = cutTake({ samples: tone(48000, (t) => 0.125 * sine(440, t)), rate: 48000 }, 'A', 69)
  const before = structuredClone(s.p)
  const frames = media.frames.size
  const rows = media.rows.size
  const trial = takeTrials(s)
  const sample = trial.hear(take, takePart)
  assert.equal(sample.pad.id, s.pad)
  assert.equal(sample.scope, 'B')
  assert.deepEqual(sample.parts, [sample.patch.parts.at(-1)])
  assert.equal(sample.solo, sample.parts[0].id)
  const id = sample.parts[0].sources[0].asset.id
  assert.equal(media.frames.get(id).samples[300], -0.5)
  assert.equal(media.rows.has(id), false)
  assert.throws(
    () =>
      trial.hear(take, (s, t) => {
        takePart(s, t)
        throw Error('No free slots')
      }),
    /No free slots/
  )
  assert.ok(media.frames.has(id))
  assert.equal(media.frames.size, frames + 1)
  const bus = trial.hear(take, addConvolver)
  assert.equal(bus.solo, undefined)
  const fx = bus.patch.bus.at(-1)
  assert.equal(media.frames.has(id), false)
  assert.equal(media.frames.get(fx.asset.id).samples[300], -0.125)
  const table = trial.hear(take, tablePart)
  assert.equal(media.frames.size, frames)
  assert.equal(media.rows.size, rows)
  assert.deepEqual(s.p, before)
  assert.equal(s.hasHistory, false)
  s.edit('Layer', () => s.localize(tablePart(s, take), s.pad))
  assert.deepEqual(s.p, table.patch)
  trial.release()
})

test('A cut can reach the current pad and shared effects, with a preview in the chosen layer', () => {
  const p = build('Layers', 'Drum')
  const pad = addPad(p, 'Skin', 40)
  const other = addPad(p, 'Bell', 41)
  addPart(p, 'osc', 'Tone', pad.id)
  const brush = addPart(p, 'field', 'Brush', pad.id)
  brush.velHigh = 70
  addPart(p, 'field', 'Dust', other.id)
  const echo = insert(p, null, 'echo')
  const s = new Session(p)
  s.select(pad.id, 'B')
  const field = s.byId.get(brush.sources[0].id)
  assert.deepEqual(takeTargets(s).map((m) => m.id).sort(), [field.id, echo.id].sort())
  assert.deepEqual(takeTargets(s, field), [s.byId.get(echo.id)])
  const take = sweep(48000)
  const trial = takeTrials(s)
  const candidate = trial.replace(take, field)
  assert.deepEqual(candidate.parts.map((b) => b.id), [brush.id])
  assert.equal(candidate.pad.id, pad.id)
  assert.equal(candidate.scope, 'B')
  assert.equal(candidate.solo, undefined)
  assert.equal(s.hasHistory, false)
  replaceMaterial(s, field, take)
  assert.deepEqual(s.p, candidate.patch)
  assert.notDeepEqual(s.val(field, 'points'), field.points)
  s.select(pad.id, 'A')
  assert.deepEqual(s.val(field, 'points'), field.points)
  trial.release()
})

test('a replacement trial uses the existing controls and releases the temporary recording', () => {
  const s = new Session(library.get('knock').open().patch)
  const m = s.p.bus.find((m) => m.kind === 'convolve')
  const original = m.asset.id
  const take = cutTake({ samples: tone(44100, (t) => sine(200, t)), rate: 44100 }, 'Echo', 50)
  const trial = takeTrials(s)
  const candidate = trial.replace(take, m)
  const fx = candidate.patch.bus.find((node) => node.id === m.id)
  assert.deepEqual(fx, { ...m, asset: fx.asset })
  assert.notEqual(fx.asset.id, original)
  assert.equal(m.asset.id, original)
  trial.release()
  assert.ok(!media.frames.has(fx.asset.id))
  assert.ok(media.frames.has(original))
})

function level(samples, harmonic) {
  const bins = math.cycleSpectrum(samples)
  return 2 * Math.hypot(bins[2 * harmonic], bins[2 * harmonic + 1])
}

test('A held pitch yields one tunable frame, including a quiet or missing fundamental', () => {
  for (const [rate, hz] of [
    [44100, 1975],
    [48000, 55],
    [96000, 329.63]
  ]) {
    const samples = tone(rate, (t) => 0.2 * sine(hz, t))
    const { frames } = extractTable({ rate, samples }).cycles.rows[0]
    assert.equal(frames.length, 1)
    assert.ok(level(frames[0].samples, 1) > 0.55)
    assert.ok(level(frames[0].samples, 2) < 0.002)
  }
  const rate = 48000
  const samples = tone(rate, (t) => 0.6 * sine(440, t) + 0.3 * sine(660, t))
  const { frames } = extractTable({ samples, rate }).cycles.rows[0]
  assert.equal(frames.length, 1)
  const [wave] = frames
  assert.ok(level(wave.samples, 1) < 0.001)
  assert.ok(Math.abs(level(wave.samples, 2) / level(wave.samples, 3) - 2) < 0.01)
})

test('A struck harmonic pair becomes one drawing with two independent ring times', () => {
  for (const [rate, hz] of [
    [44100, 110],
    [48000, 222],
    [96000, 440]
  ]) {
    const samples = tone(
      rate,
      (t) => 0.48 * Math.exp(-4 * t) * sine(hz, t) + 0.32 * Math.exp(-18 * t) * sine(2 * hz, t)
    )
    const s = new Session(library.get('init').open().patch)
    const part = partialPart(s, { samples, rate, root: 57 })
    const m = part.sources[0]
    const { points, rings, group } = m.partials
    assert.equal(points.length, 1)
    assert.deepEqual(group, [0, 1])
    assert.ok(Math.abs(rings[0] - Math.log(1000) * 250) < 30)
    assert.ok(Math.abs(rings[1] - (Math.log(1000) * 1000) / 18) < 12)
    assert.ok(Math.abs(math.hz(57 + m.pitch + m.cents / 100) / hz - 1) < 0.001)

    s.p.parts = [part]
    const file = media.pack(s.p)
    assert.equal(file.recordings, undefined)
    const render = (p) => renderNote(p, { keys: [57], frames: 9600 })
    const original = render(s.p)
    assert.ok(original.some((x) => Math.abs(x) > 0.02))
    assert.deepEqual(render(media.open(file).patch), original)
    m.life = 2
    assert.notDeepEqual(render(s.p), original)
  }
})

test('A partial bank keeps the attack separate from a moving overtone', () => {
  const s = new Session(library.get('metro').open().patch)
  s.select(s.pad, 'B')
  const take = {
    rate: 48000,
    root: 57,
    samples: tone(
      48000,
      (t) => 0.28 * sine(220, t) + 0.26 * (1 - 3 * t) * sine(440, t) + 0.42 * t * sine(880, t)
    )
  }
  const b = s.edit('Layer', () => s.localize(partialPart(s, take), s.pad))
  const m = b.sources[0]
  const { points } = m.partials
  assert.equal(points.length, 2)
  assert.equal(points[0].levels.length, 4)
  assert.ok(points[0].levels[1] > 10 * points[1].levels[1])
  assert.ok(points[1].levels[3] > 10 * points[0].levels[3])
  assert.ok(m.time > 250 && m.time < 334)
  assert.equal(s.val(b, 'on'), 1)

  const pure = { ...take, samples: tone(48000, (t) => 0.3 * sine(440, t)) }
  replaceMaterial(s, m, pure)
  assert.equal(s.val(m, 'partials').group.length, 1)
  assert.equal(s.val(m, 'time'), m.time)
  assert.equal(s.val(m, 'pitch'), m.pitch)
  s.select(s.pad, 'A')
  assert.equal(s.val(b, 'on'), 0)
  assert.equal(s.val(m, 'partials').group.length, 4)
})

test('Separate body from upper partials by strength even when the fundamental is missing', () => {
  const s = new Session(library.get('init').open().patch)
  const rate = 48000
  const samples = tone(rate, (t) => 0.32 * sine(440, t) + 0.2 * sine(660, t))
  const source = takePart(s, cutTake({ samples, rate }, 'Reed', 57)).sources[0]
  source.name = 'Reed'
  const b = partialPart(s, selectedCut(s, source))
  const m = b.sources[0]
  assert.equal(b.name, 'Reed')
  assert.equal(m.partials.points.length, 1)
  assert.deepEqual(m.partials.group, [0, 0, 1])
  const { levels } = m.partials.points[0]
  assert.equal(levels[0], 0)
  assert.ok(Math.abs(levels[1] / levels[2] - 1.6) < 0.01)
  assert.equal(m.partials.rings, undefined)
})

test('The sample cut sets frame order and travel. An extracted oscillator can stand alone.', () => {
  const rate = 48000
  const samples = tone(rate, (t) => 0.4 * sine(260, t) + t * sine(520, t))
  const s = new Session(library.get('init').open().patch)
  const source = takePart(s, cutTake({ samples, rate }, 'Rise', 60)).sources[0]
  source.start = 95
  source.end = 10
  const cut = selectedCut(s, source)
  const layer = tablePart(s, cut)
  const table = layer.sources[0]
  const { frames } = table.cycles.rows[0]
  assert.ok(frames.length >= 2 && frames.length <= 8)
  assert.equal(table.clock, 0)
  assert.ok(table.time > 200 && table.time < 285)
  assert.ok(level(frames[0].samples, 2) > 3 * level(frames.at(-1).samples, 2))
  s.p.parts = [layer]
  const file = media.pack(s.p)
  assert.equal(file.recordings, undefined)
  const original = renderNote(s.p, { keys: [60], frames: 15000 })
  const copy = renderNote(media.open(file).patch, { keys: [60], frames: 15000 })
  assert.ok(original.some((x) => Math.abs(x) > 0.01))
  assert.deepEqual(copy, original)
})

test('A click has no stable cycle to turn into a wavetable', () => {
  const samples = new Float32Array(12000)
  samples[4500] = 1
  assert.throws(() => extractTable({ samples, rate: 48000 }), /Grains/)
})

const bell = [
  [218.25, 820, 1],
  [343.18, 510, 0.67],
  [401.72, 305, 0.47],
  [877.71, 190, 0.21],
  [1991.24, 340, 0.11]
]

function strike(rate) {
  const samples = tone(rate, (t) =>
    bell.reduce((v, [hz, ms, gain]) => v + 0.3 * gain * sine(hz, t) * 0.001 ** ((1000 * t) / ms), 0)
  )
  return cutTake({ rate, samples }, 'Chime', 53)
}

test('A hit becomes independent, pitched modes that ring beyond a new Contact', () => {
  for (const rate of [44100, 96000]) {
    const s = new Session(library.get('init').open().patch)
    const source = takePart(s, strike(rate)).sources[0]
    const part = bodyPart(s, selectedCut(s, source))
    const body = part.fx[0]
    const modes = math.resonances(body, source.root).filter((m) => m.level)
    assert.equal(modes.length, bell.length)
    for (const [i, [hz, ms, gain]] of bell.entries()) {
      assert.ok(Math.abs(modes[i].frequency - hz) < 0.12)
      assert.ok(Math.abs(modes[i].decay - ms) < 5)
      assert.ok(Math.abs(modes[i].level / modes[0].level - gain) < 0.04)
    }
    assert.equal(math.resonances(body, source.root + 12)[0].frequency, modes[0].frequency * 2)
    s.p.parts = [part]
    const file = media.pack(s.p)
    assert.equal(file.recordings, undefined)
    const note = { rate, keys: [source.root], frames: 15000, gate: 1200 }
    const samples = renderNote(media.open(file).patch, note)
    assert.ok(samples.subarray(6000).some((x) => Math.abs(x) > 0.01))
    part.sources[0].contacts[0].level = 0
    assert.ok(renderNote(s.p, note).every((x) => x === 0))
  }
})

test('A 32 ms cut keeps the pitches and decays behind a noisy attack', () => {
  const rings = [
    [431.3, 260, 0.4],
    [809.2, 176, 0.6],
    [2373.2, 198, 0.3],
    [3717.8, 86, 0.15],
    [6927, 91, 0.11]
  ]
  for (const rate of [44100, 96000]) {
    let seed = 17
    const samples = Float32Array.from({ length: Math.round(rate * 0.032) }, (_, i) => {
      const t = i / rate
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const noise = (seed / 2 ** 32 - 0.5) * 0.65 * Math.exp(-180 * t)
      return rings.reduce(
        (a, [hz, ms, gain]) => a + gain * sine(hz, t) * 0.001 ** ((1000 * t) / ms),
        noise
      )
    })
    const s = new Session(library.get('init').open().patch)
    const measured = (samples) => {
      const body = bodyPart(s, cutTake({ rate, samples }, 'Latch', 60, true)).fx[0]
      return math.resonances(body).filter((r) => r.level)
    }
    const result = measured(samples)
    assert.equal(result.length, rings.length)
    for (const [i, [hz, ms]] of rings.entries()) {
      assert.ok(Math.abs(result[i].frequency - hz) < 1)
      assert.ok(Math.abs(result[i].decay - ms) < 7)
    }
    const padded = new Float32Array(rate / 2)
    padded.set(samples)
    assert.deepEqual(measured(padded), result)
  }
})

test('Early reflections leave the main pitch of a skin audible', () => {
  const s = new Session(library.get('init').open().patch)
  const hit = (t) =>
    t < 0
      ? 0
      : 0.6 * sine(168, t) * 0.001 ** (t / 0.35) + 0.32 * sine(349, t) * 0.001 ** (t / 0.165)
  for (const rate of [44100, 96000]) {
    const samples = tone(
      rate,
      (t) =>
        hit(t) +
        0.2 *
          (hit(t - 0.025) + 0.83 * hit(t - 0.037) + 0.64 * hit(t - 0.052) + 0.45 * hit(t - 0.071))
    )
    const shell = bodyPart(s, { rate, samples }).fx[0]
    const [main] = math.resonances(shell).filter((r) => r.level)
    assert.ok(Math.abs(main.frequency - 168) < 2)
  }
})

test('A faint steady tone behind a pitch sweep cannot become the whole instrument', () => {
  const s = new Session(library.get('init').open().patch)
  const rate = 48000
  const samples = tone(
    rate,
    (t) => sine(110 + 1200 * t, t) * Math.exp(-21 * t) + 0.02 * sine(2512, t) * Math.exp(-24 * t)
  )
  assert.throws(() => bodyPart(s, { rate, samples }), /No clear ringing/)
})

test('A brush uses the noise and ringing of one cut without storing the sample', () => {
  const s = new Session(library.get('init').open().patch)
  const rate = 48000
  function brush(depth) {
    let seed = 471
    const samples = tone(rate, (t) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const noise = (seed / 2 ** 32 - 0.5) * depth * Math.exp(-180 * t)
      return 0.46 * sine(610, t) * 0.001 ** (t / 0.4) + noise
    })
    return bodyPart(s, { samples, rate }, 'field')
  }
  assert.throws(() => brush(0), /try Tap/)
  assert.equal(s.p.parts.length, 1)
  const soft = brush(0.12)
  const bright = brush(0.65)
  const [source] = bright.sources
  const [shell] = bright.fx
  assert.equal(source.kind, 'field')
  assert.ok(source.points.length >= 2)
  assert.equal(shell.kind, 'body')
  assert.ok(Math.abs(math.resonances(shell).find((r) => r.level).frequency - 610) < 1)
  assert.ok(shell.mix > 0 && shell.mix < soft.fx[0].mix && soft.fx[0].mix < 100)
  s.p.parts = [bright]
  const file = media.pack(s.p)
  assert.equal(file.recordings, undefined)
  const sound = renderNote(media.open(file).patch, { keys: [60], frames: 9600 })
  assert.ok(sound.some((x) => Math.abs(x) > 0.01))
})

test('Borrowing a shell on a pad keeps the original pitch and only the selected stroke', () => {
  const s = new Session(library.get('metro').open().patch)
  s.select(s.pad, 'B')
  const b = s.edit('Layer', () => s.localize(bodyPart(s, strike(48000)), s.pad))
  assert.equal(s.val(b, 'on'), 1)
  assert.ok(Math.abs(math.resonances(b.fx[0], 39)[0].frequency - bell[0][0]) < 0.12)
  s.select(s.pad, 'A')
  assert.equal(s.val(b, 'on'), 0)
})

test('Beating inside one spectral peak yields two independently editable modes', () => {
  const s = new Session(library.get('init').open().patch)
  const rate = 48000
  const samples = tone(
    rate,
    (t) => 0.35 * sine(261.63, t) * 0.001 ** (t / 2.7) + 0.24 * sine(266.34, t) * 0.001 ** (t / 1.6)
  )
  const part = bodyPart(s, { rate, samples })
  const rings = math.resonances(part.fx[0]).filter((m) => m.level)
  assert.equal(rings.length, 2)
  assert.ok(Math.abs(rings[0].frequency - 261.63) < 0.02)
  assert.ok(Math.abs(rings[1].frequency - 266.34) < 0.02)
  assert.ok(Math.abs(rings[0].decay - 2700) < 3)
  assert.ok(Math.abs(rings[1].decay - 1600) < 3)
})

test('A burst of noise leaves the part list alone', () => {
  const s = new Session(library.get('init').open().patch)
  let seed = 482
  const samples = tone(48000, (t) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (seed / 2 ** 32 - 0.5) * Math.exp(-12 * t)
  })
  assert.throws(() => bodyPart(s, { rate: 48000, samples }), /No clear ringing/)
  const attack = samples.subarray(0, 1536)
  assert.throws(() => bodyPart(s, { rate: 48000, samples: attack }), /No clear ringing/)
  assert.equal(s.p.parts.length, 1)
})

function sweep(rate) {
  let seed = 38,
    low = 0,
    prior = 0
  const samples = tone(rate, (t) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const x = seed / 2 ** 32 - 0.5
    low += (x - low) * (1 - Math.exp((-2 * Math.PI * 550) / rate))
    const high = x - prior
    prior = x
    return 0.68 * sine(3000, t) + (t < 0.11 ? low : t > 0.19 && t < 0.29 ? high * 0.18 : 0)
  })
  return { samples, rate }
}

test('The noise drawing follows a dark brush, a gap and a bright brush under a held pitch', () => {
  for (const rate of [44100, 96000]) {
    const s = new Session(library.get('init').open().patch)
    s.p.parts[0].on = 0
    const part = fieldPart(s, sweep(rate))
    const field = part.sources[0]
    assert.ok(field.points.length >= 4 && field.points.length <= 12)
    assert.equal(field.time, 1000 / 3)
    const dark = fieldBands(field.points, 0.18)
    const bright = fieldBands(field.points, 0.68)
    assert.ok(Math.hypot(...dark.slice(0, 4)) > 3 * Math.hypot(...dark.slice(10)))
    assert.ok(Math.hypot(...bright.slice(10)) > 4 * Math.hypot(...bright.slice(0, 4)))
    assert.ok(Math.hypot(...fieldBands(field.points, 0.47)) < 0.15)
    const file = media.pack(s.p)
    assert.equal(file.recordings, undefined)
    const sound = renderNote(media.open(file).patch, { keys: [60], frames: 24000 })
    assert.ok(sound.some((x) => Math.abs(x) > 0.01))
    assert.ok(sound.subarray(18000).every((x) => Math.abs(x) < 1e-5))
  }
})

test('A pitch alone leaves no texture. A new field plays on just the chosen stroke.', () => {
  const s = new Session(library.get('metro').open().patch)
  const rate = 48000
  assert.throws(
    () => fieldPart(s, { rate, samples: tone(rate, (t) => sine(423.4, t)) }),
    /No clear noise/
  )
  assert.throws(() => fieldPart(s, { rate, samples: new Float32Array(18) }), /longer cut/)
  const count = s.p.parts.length
  s.select(s.pad, 'B')
  const b = s.edit('Brush', () => s.localize(fieldPart(s, sweep(rate)), s.pad))
  assert.equal(s.val(b, 'on'), 1)
  assert.equal(b.amp.length, 334)
  s.select(s.pad, 'A')
  assert.equal(s.val(b, 'on'), 0)
  s.undo()
  assert.equal(s.p.parts.length, count)
})

test('Changing material keeps the player, controls and wiring and undoes as one edit', () => {
  const rate = 48000
  const sineTake = cutTake({ samples: tone(rate, (t) => sine(220, t)), rate }, 'Pure', 57)
  for (const [key, field, take] of [
    ['oriel', 'cycles', sineTake],
    ['carbonPaper', 'asset', sineTake],
    ['rain', 'points', sweep(rate)],
    ['porcelain', 'modes', strike(rate)]
  ]) {
    const s = new Session(library.get(key).open().patch)
    const { sources, fx } = s.p.parts[0]
    const target = [...sources, ...fx].find((m) => m[field])
    const before = structuredClone(s.p)
    const original = target[field]
    replaceMaterial(s, target, take)
    assert.notDeepEqual(s.byId.get(target.id)[field], original)
    assert.deepEqual(s.p.links, before.links)
    assert.deepEqual(s.p.parts[0].amp, before.parts[0].amp)
    if (field === 'modes') assert.equal(target.tune, before.parts[0].fx[0].tune)
    if (field === 'points') assert.equal(target.time, before.parts[0].sources[0].time)
    s.undo()
    assert.deepEqual(s.p, before)
  }
})

test('Replacing the modes on a ghost stroke keeps the other geometry and tuning', () => {
  const s = new Session(library.get('metro').open().patch)
  const part = s.edit('Shell', () => bodyPart(s, strike(48000)))
  const body = part.fx[0]
  const rate = 48000
  const samples = tone(rate, (t) => sine(300, t) * 0.001 ** (t / 0.7))
  s.select(s.pad, 'B')
  replaceMaterial(s, body, { samples, rate })
  assert.equal(s.val(body, 'modes').levels.filter(Boolean).length, 1)
  assert.equal(s.val(body, 'mode'), 0)
  assert.equal(s.val(body, 'tune'), body.tune)
  s.select(s.pad, 'A')
  assert.equal(s.val(body, 'modes').levels.filter(Boolean).length, bell.length)
  assert.equal(s.val(body, 'mode'), body.mode)
})
