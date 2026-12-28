'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { engine, math } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { addPart, addSource, replace } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { copy } = require('../../src/editor/model/patch.js')
const {
  cycle,
  readPeriod,
  spaced,
  insertAt,
  addFrame,
  moveFrame,
  line
} = require('../../src/editor/model/wavetable.js')
const { validate } = require('../../src/editor/model/material.js')
const { limits } = require('../../src/knf/patch/catalog.js')

function table() {
  const p = build('Scan')
  p.echo.on = 0
  const b = addPart(p, 'table', 'Reed', '', { width: 0 }, { a: 0.1, d: 1, s: 100 })
  return { p, b, m: b.sources[0] }
}

const wave = (m, seek) => math.waveform({ ...m, seek }, 48000).samples.slice()

test('a table preserves phase and relative amplitude between adjacent cycles', () => {
  const { m } = table()
  const sine = cycle('Sine')
  m.cycles = spaced([sine, sine.map((v) => 0.25 - 0.5 * v), cycle('Saw')])
  const a = wave(m, 0)
  const b = wave(m, 50)
  const c = wave(m, 100)
  assert.ok(Math.abs(a[128] - 1) < 1e-5)
  assert.ok(
    difference(
      b,
      a.map((v) => -v / 2)
    ) < 1e-6
  )
  assert.ok(
    difference(
      wave(m, 25),
      a.map((v) => v / 4)
    ) < 1e-6
  )
  assert.ok(
    difference(
      wave(m, 75),
      b.map((v, i) => (v + c[i]) / 2)
    ) < 1e-6
  )
  m.cycles = spaced([sine])
  assert.deepEqual(wave(m, 99), a)
})

test('adding an in-between frame preserves the sweep and moving it only changes its neighbourhood', () => {
  const { p, m } = table()
  Object.assign(m, { warp: 41, stereo: 77, unison: 4, width: 23 })
  const before = Array.from({ length: 101 }, (_, i) => wave(m, i))
  const at = insertAt(m.cycles, 0.46)
  const i = addFrame(m.cycles, at)
  assert.equal(i, 2)
  assert.equal(m.cycles[i].at, 0.46)
  for (const [x, original] of before.entries()) assert.ok(difference(wave(m, x), original) < 1e-6)
  moveFrame(m.cycles, i, 0.6)
  assert.ok(difference(wave(m, 46), before[46]) > 0.01)
  for (const x of [0, 17, 33, 67, 81, 100]) assert.deepEqual(wave(m, x), before[x])
  moveFrame(m.cycles, i, 0)
  assert.ok(m.cycles[i].at > m.cycles[i - 1].at)
  validate(p)
  m.cycles[i].at = m.cycles[i - 1].at
  assert.throws(() => validate(p))
})

test('a quick stroke fills skipped samples and both ends meet at one value', () => {
  const samples = cycle('Sine')
  const n = samples.length
  line(samples, { index: n, value: 1 }, { index: n - 4, value: -1 })
  assert.deepEqual(samples.slice(-4), [-1, -0.5, 0, 0.5])
  assert.equal(samples[0], 1)
})

test('the top of a bent cycle stays in band and an asymmetric wave stays centred', () => {
  const { m } = table()
  const n = math.waveSamples - 1
  const tau = 2 * Math.PI
  m.cycles = spaced([
    cycle('Square'),
    cycle('Sine').map((_, i) => Math.cos((tau * i) / limits.cycleSamples))
  ])
  for (const warp of [-100, 0, 100]) {
    for (const bin of [17, 43, 65, 91, 157]) {
      const key = 69 + 12 * Math.log2((48000 * bin) / (n * 440))
      const x = math.waveform({ ...m, warp, seek: 37 }, 48000, [], key).samples.slice(0, n)
      const energy = x.reduce((s, v) => s + v * v, 0) / n
      assert.ok(energy > 0.02)
      // only integer multiples below nyquist should carry energy.
      let harmonics = 0
      for (let k = bin; k < n / 2; k += bin) {
        let real = 0,
          imaginary = 0
        for (let i = 0; i < n; i++) {
          real += x[i] * Math.cos((tau * i * k) / n)
          imaginary += x[i] * Math.sin((tau * i * k) / n)
        }
        harmonics += (2 * (real * real + imaginary * imaginary)) / (n * n)
      }
      assert.ok(energy - harmonics < 1e-8)
    }
  }
})

test('redrawing under held keys preserves phase and sends new notes straight to the edit', () => {
  const { p, m } = table()
  Object.assign(m, { unison: 3, stereo: 90, warp: 42 })
  const run = play(p)
  const reference = play(copy(p))
  const { post } = run(1303)
  reference(1303)
  m.cycles[0].samples.fill(0)
  post({ type: 'panel', changes: [{ id: m.id, key: 'cycles', value: m.cycles, scope: '' }] })
  post({ type: 'on', id: 'fresh', key: 58, v: 98 })
  const dry = reference(201)
  const after = run(201)
  for (const key of ['samples', 'right']) {
    const expected = dry[key].map((x, i) => x * Math.max(0, 1 - i / 96))
    assert.ok(difference(after[key], expected) < 1e-7)
  }
})

test('a wavetable can drive or receive every oscillator connection in the live trace', () => {
  const { p, b, m } = table()
  const input = addSource(p, b, 'table', { seek: 58, warp: -51, ratio: 1.4, depth: 72 }, m)
  Object.assign(m, { seek: 89, warp: 37, ratio: 1.6 })
  const rate = 44100
  const key = 60
  for (const link of [0, 1, 2, 3]) {
    input.link = link
    const expected = math.waveform(m, rate, [input], key).samples.slice()
    assert.notDeepEqual(expected, math.waveform(m, rate, [], key).samples)
    const player = engine(rate)
    player.message({ type: 'program', patch: p })
    player.message({ type: 'listen', id: m.id })
    player.message({ type: 'on', id: 'held', key, v: 127 })
    const x = new Float32Array(expected.length)
    player.render(x, new Float32Array(x.length))
    const level = Math.max(...x.slice(10)) / Math.max(...expected.slice(10))
    assert.ok(level > 0)
    assert.ok(x.every((v, i) => i < 10 || Math.abs(v - level * expected[i]) < 1e-6))
  }
})

test('reject malformed cycles in active and parked engines', () => {
  for (const cycles of [
    [],
    [[]],
    [[1, 2]],
    [cycle('Sine').fill(-1.1)],
    Array(limits.frames + 1).fill(cycle('Saw'))
  ]) {
    const { p, m } = table()
    m.cycles = spaced(cycles)
    assert.throws(() => validate(p))
    replace(p, m, 'osc')
    assert.throws(() => validate(p))
  }
})

test('an isolated frame follows live phase and warp while the patch and its stereo returns keep playing', () => {
  const { m, p, b } = table()
  Object.assign(m, { seek: 5, warp: -32, width: 19, unison: 5, stereo: 78, scatter: 54 })
  const driver = addSource(p, b, 'osc', 'Driver')
  Object.assign(driver, { to: m.id, depth: 12, level: 0, ratio: 2 })
  p.echo.on = 1
  b.amp.send = 27
  const live = play(p)
  const untouched = play(p)
  const locked = copy(p)
  locked.parts[0].sources[0].seek = 100
  const reference = play(locked, m)
  const { post } = live(73)
  untouched(73)
  reference(73)
  post({ type: 'listen', id: m.id, band: 'frame', index: 3 })
  for (const n of [17, 119, 2048]) {
    live(n)
    reference(n)
    untouched(n)
  }

  const tapped = live(1293)
  const atEnd = reference(1293)
  const normal = untouched(1293)
  for (const side of ['samples', 'right']) {
    assert.ok(difference(tapped[side], atEnd[side]) < 1e-6)
    assert.ok(difference(tapped[side], normal[side]) > 0.01)
  }

  post({ type: 'listen', id: m.id, band: 'frame', index: 1 })
  live(4013)
  untouched(4013)
  post({ type: 'listen', id: '' })
  live(1301)
  untouched(1301)
  const back = live(9000)
  const withoutTap = untouched(9000)
  assert.deepEqual(back.samples, withoutTap.samples)
  assert.deepEqual(back.right, withoutTap.right)
})

test('capture one period at an arbitrary length and reject frequencies above the frame bandwidth', () => {
  const tone = (n, h) =>
    Float32Array.from(
      { length: n },
      (_, i) => 0.04 + 0.83 * Math.cos((h * i * 2 * Math.PI) / n + 0.65)
    )
  const target = tone(limits.cycleSamples, 5)
  for (const n of [11, 57, 174, 256, 257, 1835, 2048, 65536, 184653]) {
    assert.ok(difference(readPeriod(tone(n, 5)), target) < 3e-6)
  }
  const rejected = readPeriod(tone(4096, 191))
  assert.ok(rejected.every((value) => Math.abs(value - 0.04) < 2e-6))
  const alternating = readPeriod(new Float32Array([1, -1, 1, -1]))
  assert.ok(
    alternating.every(
      (x, i) => Math.abs(x - Math.cos((4 * Math.PI * i) / alternating.length)) < 2e-6
    )
  )
})

test('taking a reversed cut includes its boundaries and leaves the shared recording alone', () => {
  const data = Float32Array.from({ length: 513 }, (_, i) => (i % 31) / 32)
  const original = data.slice()
  const left = 85
  const right = 318
  const start = (left / 512) * 100,
    end = (right / 512) * 100
  const cut = data.slice(left, right + 1)
  assert.deepEqual(readPeriod(data, start, end), readPeriod(cut))
  assert.deepEqual(readPeriod(data, end, start), readPeriod(cut.reverse()))
  assert.deepEqual(data, original)
  assert.throws(() => readPeriod(data, start, start), /3 samples/)
  data[200] = NaN
  assert.throws(() => readPeriod(data, start, end), /Invalid audio/)
})
