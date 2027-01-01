'use strict'
const { insert } = require('../../src/editor/model/chain.js')
const test = require('node:test')
const assert = require('node:assert/strict')
const { engine, math } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { addPart, addSource, addMod, route, replace } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { wireBetween } = require('../../src/editor/model/oscillators.js')
const { copy } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { warpProjection } = require('../../src/editor/modules/table/warp.js')
const {
  cycle,
  cycleScale,
  readPeriod,
  normalize,
  fitCycle,
  spaced,
  blend,
  duplicateRow,
  smooth,
  smoothRange,
  transition,
  insertAt,
  addFrame,
  moveFrame,
  line
} = require('../../src/editor/model/wavetable.js')
const { validate } = require('../../src/editor/model/material.js')
const { limits } = require('../../src/knf/patch/catalog.js')

function table() {
  const p = build('Scan')
  const b = addPart(p, 'table', 'Reed', '', { width: 0 }, { a: 0.1, d: 1, s: 100 })
  return { p, b, m: b.sources[0] }
}

const wave = (m, seek) => math.waveform({ tone: { ...m, seek }, rate: 48000 }).samples.slice()

test('quiet cycles zoom in steps and drawing keeps the original amplitude scale', () => {
  const samples = [0, 0.18, 0, -0.12]
  assert.equal(cycleScale(samples), 1)
  const scale = cycleScale(samples, true)
  assert.equal(scale, 0.25)
  line(samples, { index: 1, value: 1 }, { index: 3, value: -1 }, scale)
  assert.deepEqual(samples, [0, 0.25, 0, -0.25])
  assert.equal(cycleScale(samples, true), scale)
  assert.equal(cycleScale([0, 0], true), 1)
  assert.equal(cycleScale([1e-5, -1e-5], true), 1 / 64)
  assert.equal(cycleScale([-1.4, 0.1], true), 1.4)
})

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

test('Odd splits a saw before Warp and the two halves restore the original', () => {
  const { m } = table()
  const saw = cycle('Saw')
  const odd = cycle('Square').map((v) => v * 0.5)
  const even = saw.map((_, i) => saw[(i * 2) % saw.length] * 0.5)
  m.cycles = spaced([saw])
  for (const warp of [0, 71, -67]) {
    m.warp = warp
    const dry = wave(m, 0)
    const hollow = wave({ ...m, odd: 100 }, 0)
    const octave = wave({ ...m, odd: -100 }, 0)
    assert.ok(difference(hollow, wave({ ...m, cycles: spaced([odd]) }, 0)) < 1e-6)
    assert.ok(difference(octave, wave({ ...m, cycles: spaced([even]) }, 0)) < 1e-6)
    assert.ok(
      difference(
        dry,
        hollow.map((v, i) => v + octave[i])
      ) < 1e-6
    )
  }
})

test('a moving comb interval cuts multiples before Warp and Pull', () => {
  const { m } = table()
  const saw = cycle('Saw')
  m.cycles = spaced([saw])
  for (const combStep of [4, 8]) {
    const lag = saw.length / combStep
    for (const odd of [-100, 100]) {
      const folded = saw.map((v, i) => {
        const echo = saw[(i + saw.length - lag) % saw.length]
        return (v - Math.sign(odd) * echo) / 2
      })
      for (const warp of [0, -63]) {
        const shape = { ...m, warp, pull: warp / 2 }
        const reference = wave({ ...shape, cycles: spaced([folded]) }, 0)
        assert.ok(difference(wave({ ...shape, combStep, odd }, 0), reference) < 2e-6)
      }
    }
  }
})

test('changing comb interval on a held stack keeps its phase across host blocks', () => {
  const { p, m } = table()
  Object.assign(m, { cycles: spaced([cycle('Saw')]), unison: 3, width: 32, odd: 86 })
  const whole = play(p)
  const split = play(p)
  const edit = (voice, value) =>
    voice(128).post({ type: 'panel', changes: [{ id: m.id, key: 'combStep', value }] })
  let elapsed = 0
  for (const interval of [13.5, 2]) {
    edit(whole, interval)
    edit(split, interval)
    const expected = whole(256)
    const chunks = [17, 72, 94, 73].map((n) => split(n))
    m.combStep = interval
    const stable = play(p)
    elapsed += 128 + expected.samples.length
    stable(elapsed - 64)
    const end = stable(64)
    for (const side of ['samples', 'right']) {
      assert.ok(
        difference(
          chunks.flatMap((c) => [...c[side]]),
          expected[side]
        ) < 2e-6
      )
      assert.ok(difference(expected[side].subarray(192), end[side]) < 2e-6)
    }
  }
})

test('a routed Odd edit ramps through split buffers and returns to the same held phases', () => {
  const { p, m } = table()
  Object.assign(m, { cycles: spaced([cycle('Saw')]), warp: 48, unison: 3, width: 25 })
  const macro = addMod(p, 'macro', 'Hollow', { value: 0 })
  route(p, macro, m, 'odd', 100)
  const live = play(p)
  const dry = play(p)
  macro.value = 100
  const hollow = play(p)
  const { post } = live(128)
  assert.ok(difference(dry(128).samples, hollow(128).samples) > 0.01)
  for (const value of [100, 0]) {
    post({ type: 'panel', changes: [{ id: macro.id, key: 'value', value }] })
    const a = dry(128)
    const b = hollow(128)
    const first = live(17)
    const rest = live(111)
    for (const side of ['samples', 'right']) {
      const heard = [...first[side], ...rest[side]]
      const expected = a[side].map((sample, i) => {
        const t = Math.min(1, i / 64)
        return sample + (b[side][i] - sample) * (value ? t : 1 - t)
      })
      assert.ok(difference(heard, expected) < 1e-6)
    }
  }
})

test('adding an in-between frame preserves the sweep and moving it only changes its neighbourhood', () => {
  const { p, m } = table()
  Object.assign(m, { warp: 41, stereo: 77, unison: 4, width: 23 })
  const before = Array.from({ length: 101 }, (_, i) => wave(m, i))
  const frames = m.cycles.rows[0].frames
  const at = insertAt(frames, 0.46)
  const i = addFrame(frames, at)
  assert.equal(i, 2)
  assert.equal(frames[i].at, 0.46)
  for (const [x, original] of before.entries()) assert.ok(difference(wave(m, x), original) < 1e-6)
  moveFrame(frames, i, 0.6)
  assert.ok(difference(wave(m, 46), before[46]) > 0.01)
  for (const x of [0, 17, 33, 67, 81, 100]) assert.deepEqual(wave(m, x), before[x])
  moveFrame(frames, i, 0)
  assert.ok(frames[i].at > frames[i - 1].at)
  validate(p)
  frames[i].at = frames[i - 1].at
  assert.throws(() => validate(p))
})

test('a local smoothing stroke preserves the join, mean and headroom', () => {
  const wave = Array.from({ length: 256 }, (_, i) => (i % 2 ? 1.2 : -0.6))
  const result = smoothRange(wave, 32, 180, 12)
  assert.deepEqual(result, smoothRange(wave, 180, 32, 12))
  assert.deepEqual(result.slice(0, 33), wave.slice(0, 33))
  assert.deepEqual(result.slice(180), wave.slice(180))
  const sum = (a) => a.reduce((x, y) => x + y, 0)
  assert.ok(Math.abs(sum(result) - sum(wave)) < 1e-9)
  assert.ok(sum(result.map((x) => x * x)) < sum(wave.map((x) => x * x)))
  assert.ok(Math.abs(result[95] - result[96]) < 0.001)
  assert.deepEqual(smoothRange(wave, 0, 256, 0), wave)
  assert.deepEqual(smoothRange(wave, 100, 100, 4), wave)
})

test('transition previews stay inside the selected pair and insert exactly what was heard', () => {
  const waves = ['Sine', 'Triangle', 'Saw'].map((name) => cycle(name))
  assert.equal(transition(spaced(waves.slice(0, 1)), 0), undefined)
  for (const mode of ['linear', 'step', 'spectral', 'aligned']) {
    const frames = spaced(waves)
    frames[1].at = 0.25
    const original = copy(frames)
    const pair = transition(frames, 2, 0.25)
    assert.equal(pair.left, 1)
    assert.equal(pair.at, 0.4375)
    assert.equal(pair.fits, true)
    const preview = blend([pair.from, pair.to], pair.at, mode)
    assert.deepEqual(frames, original)
    const i = addFrame(frames, pair.at, blend(frames, pair.at, mode))
    assert.deepEqual(frames[i].samples, preview)
    frames.splice(i, 1)
    assert.deepEqual(frames, original)
  }
  const tight = spaced(waves)
  tight[1].at = 0.001
  assert.equal(transition(tight, 0).fits, false)
  assert.equal(transition(tight, 1, 0).fits, false)
  assert.equal(transition(tight, 1, 1).fits, false)
})

test('insert a spectral frame, reshape a copy of the row and return to the original', () => {
  for (const mode of ['spectral', 'aligned']) {
    const { p, m } = table()
    const frames = spaced([cycle('Triangle'), cycle('Saw')])
    const grid = (m.cycles = { blend: mode, rows: [{ at: 0, frames }] })
    const before = Array.from({ length: 21 }, (_, i) => wave(m, i * 5))
    const at = 0.46
    const index = addFrame(frames, at, blend(frames, at, mode))
    assert.equal(index, 1)
    for (const [i, samples] of before.entries())
      assert.ok(difference(samples, wave(m, i * 5)) < 1e-5)
    const next = duplicateRow(grid, 0)
    grid.rows[next].frames[1].samples.fill(0)
    m.row = 100
    assert.ok(wave(m, 46).every((v) => Math.abs(v) < 1e-5))
    m.row = 0
    assert.ok(difference(wave(m, 50), before[10]) < 1e-5)
    validate(p)
  }
  const crest = cycle('Sine').map((v) => v * 1.3)
  assert.ok(smooth(crest)[limits.cycleSamples / 4] > 1.29)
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
  for (const [warp, warpBends, warpFocus, pull = 0, pullSpan = 80] of [
    [-100, 1, 0],
    [0, 1, 0],
    [100, 1, 0],
    [1.1, 1, 37],
    [-100, 1.8, 37],
    [83, 3, 41],
    [100, 7.35, 76],
    [-80, 16, 50],
    [0, 1, 0, 100, 20],
    [0, 1, 0, -100, 80],
    [80, 3.5, 20, 100, 100]
  ]) {
    for (const bin of [3, 9, 17, 37, 43, 65, 91, 157]) {
      const key = 69 + 12 * Math.log2((48000 * bin) / (n * 440))
      const x = math
        .waveform({
          tone: { ...m, warp, warpBends, warpFocus, pull, pullSpan, pullPoint: 95, seek: 37 },
          rate: 48000,
          key
        })
        .samples.slice(0, n)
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

test('a moving bend stays periodic and leaves the original cycle editable', () => {
  const { m } = table()
  const sine = cycle('Sine')
  m.cycles = spaced([sine])
  const dry = wave(m, 0)
  Object.assign(m, { warpBends: 4, warpFocus: 25 })
  assert.deepEqual(wave(m, 0), dry)
  m.warp = 80

  const sound = wave(m, 0)
  const quarter = (sound.length - 1) / 4
  // the focus and its repeats stay in place. the rate there sets their gain.
  assert.ok(Math.abs(sound[quarter] / dry[quarter] - 1.784) < 1e-4)
  assert.ok(Math.abs(sound[0] - sound.at(-1)) < 1e-6)
  m.warpFocus = 37.5
  const moved = wave(m, 0)
  assert.ok(Math.abs(moved[quarter] / dry[quarter] - 0.216) < 1e-4)

  m.warpBends = 4.5
  const middle = wave(m, 0)
  assert.ok(difference(middle, moved) > 0.1)
  assert.ok(Math.abs(middle[0] - middle.at(-1)) < 1e-6)
  for (const warpBends of [3.9999, 4.0001])
    assert.ok(difference(wave({ ...m, warpBends }, 0), moved) < 1e-5)
  assert.deepEqual(sine, cycle('Sine'))
})

test('Pull moves one landmark through the seam and leaves the rest of the cycle alone', () => {
  const { m } = table()
  m.cycles = spaced([cycle('Sine')])
  const dry = wave(m, 0)
  const n = dry.length - 1
  for (const [point, shift] of [
    [4, 1],
    [4, -1],
    [15, 1]
  ]) {
    m.pullPoint = (100 * point) / 16
    m.pullSpan = 50
    m.pull = 62.5 * shift
    const target = ((point + shift) % 16) / 16
    const wet = wave(m, 0)
    assert.ok(Math.abs(wet[target * n] - dry[(point * n) / 16]) < 1e-6)
    assert.ok(difference(dry, wet) > 0.1)
    for (let i = 0; i <= n; ++i) {
      const distance = ((i / n - target + 1.5) % 1) - 0.5
      if (Math.abs(distance) >= 0.25) assert.equal(wet[i], dry[i])
    }
    assert.equal(wet[0], wet[n])
  }
})

test('Pull keeps upper harmonics audible on the original clock', () => {
  const { m } = table()
  const key = 69 + 12 * Math.log2((48000 * 7) / ((math.waveSamples - 1) * 440))
  const hear = (pull) => math.waveform({ tone: { ...m, pull }, rate: 48000, key }).samples.slice()
  const sine = cycle('Sine')
  m.cycles = spaced([sine])
  assert.ok(difference(hear(100), hear(0)) > 0.1)
  m.cycles = spaced([sine.map((_, i) => sine[(i * 17) % sine.length])])
  const high = hear(100)
  assert.ok(Math.max(...high) > 0.9)
  assert.ok(difference(high, hear(0)) < 1e-6)
})

test('changing the size of a pull starts at the old spectrum', () => {
  const { p, m } = table()
  Object.assign(m, {
    cycles: spaced([cycle('Square'), cycle('Saw')]),
    seek: 33,
    warp: 43,
    warpBends: 3,
    pull: 100,
    pullPoint: 40,
    pullSpan: 80
  })
  const steady = play(p)
  const moved = play(p)
  steady(512)
  moved(512).post({ type: 'panel', changes: [{ id: m.id, key: 'pullSpan', value: 20 }] })
  const a = steady(128).samples
  const b = moved(128).samples
  assert.equal(a[0], b[0])
  assert.ok(difference(a, b) > 0.01)
})

test('moving Pull across the seam and releasing it keep the same time in short buffers', () => {
  const { p, m } = table()
  Object.assign(m, {
    cycles: spaced([cycle('Square'), cycle('Saw')]),
    seek: 37,
    odd: -12,
    warp: 38,
    warpBends: 2.5,
    width: 70,
    unison: 5,
    pullPoint: 96
  })
  const whole = play(p)
  const split = play(p)
  const a = whole(128)
  const b = split(128)
  for (const [pull, pullPoint, pullSpan] of [
    [90, 96, 80],
    [-74, 4, 32],
    [0, 98, 100]
  ]) {
    const changes = Object.entries({ pull, pullPoint, pullSpan }).map(([key, value]) => ({
      id: m.id,
      key,
      value
    }))
    for (const part of [a, b]) part.post({ type: 'panel', changes })
    const reference = whole(128)
    let at = 0
    for (const size of [7, 23, 43, 55]) {
      const heard = split(size)
      for (const side of ['samples', 'right'])
        assert.ok(difference(heard[side], reference[side].subarray(at, at + size)) < 1e-6)
      at += size
    }
  }
})

test('the reference under Pull keeps the current Warp and shows the limit at pitch', () => {
  const { m } = table()
  Object.assign(m, {
    cycles: spaced([cycle('Saw'), cycle('Sine')]),
    seek: 23,
    warp: 38,
    warpBends: 2.5,
    pull: 80,
    pullPoint: 93,
    pullSpan: 85
  })
  const rate = 48000
  const a = wave({ ...m, pull: 0 }, m.seek)
  const b = wave({ ...m, warp: 0 }, m.seek)
  const result = wave(m, m.seek)
  const hz = rate / (math.waveSamples - 1)
  const view = math.warpCycle(m, hz, rate, 'pull')
  assert.deepEqual(view.before, a)
  assert.deepEqual(view.after, result)
  assert.equal(view.depth, m.pull)
  assert.deepEqual(math.warpCycle(m, hz, rate).before, b)
  assert.ok(math.warpCycle(m, 800, rate, 'pull').depth < m.pull)
  const high = math.warpCycle(m, 2200, rate, 'pull')
  assert.equal(high.depth, 0)
  assert.deepEqual(high.before, high.after)
})

test('Pull places its grip on the sounding cycle across the seam', () => {
  const { m } = table()
  Object.assign(m, { pull: 80, pullPoint: 96, pullSpan: 75 })
  const frame = { tone: m, key: 48, rate: 48000, inputs: [] }
  const { mark, base, bent } = warpProjection(frame, 'pull')
  assert.equal(mark.origin, 0.96)
  assert.ok(Math.abs(mark.centre - 0.08) < 1e-6)
  assert.ok(mark.left > mark.right)
  assert.ok(mark.y > 0 && mark.y < 1)
  assert.notEqual(base, bent)
  assert.equal(warpProjection(frame, 'warp').mark, null)
})

test('Warp shows the cycle on each side of the bend at the current pitch', () => {
  const { m } = table()
  Object.assign(m, {
    cycles: spaced([cycle('Square'), cycle('Sine')]),
    seek: 33,
    odd: -12,
    warp: -80,
    warpBends: 4.5,
    warpFocus: 28
  })
  const rate = 48000
  const dry = wave({ ...m, warp: 0 }, m.seek)
  const wet = wave(m, m.seek)
  const view = math.warpCycle(m, rate / (math.waveSamples - 1), rate)
  assert.deepEqual(view.before, dry)
  assert.deepEqual(view.after, wet)
  assert.equal(view.depth, m.warp)

  const mid = math.warpCycle(m, 1000, rate)
  assert.ok(mid.depth > m.warp && mid.depth < 0)
  const high = math.warpCycle(m, 2000, rate)
  assert.equal(Math.abs(high.depth), 0)
  assert.deepEqual(high.after, high.before)
})

test('redrawing under held keys preserves phase and sends new notes straight to the edit', () => {
  const { p, m } = table()
  Object.assign(m, { unison: 3, stereo: 90, warp: 42 })
  const run = play(p)
  const reference = play(copy(p))
  const { post } = run(1303)
  reference(1303)
  m.cycles.rows[0].frames[0].samples.fill(0)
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
  const input = addSource(p, b, 'table', { seek: 58, warp: -51, ratio: 1.4 }, m, { depth: 72 })
  const wire = wireBetween(b, input, m)
  Object.assign(m, { seek: 89, warp: 37, ratio: 1.6 })
  const rate = 44100
  const key = 60
  for (const link of [0, 1, 2, 3]) {
    wire.link = link
    const expected = math.waveform({ tone: m, rate, inputs: [input, wire], key }).samples.slice()
    assert.notDeepEqual(expected, math.waveform({ tone: m, rate, key }).samples)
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
    [Array(480).fill(0)],
    [cycle('Saw'), cycle('Saw', 512)],
    [cycle('Sine').fill(-1.1)],
    Array(limits.tableFrames + 1).fill(cycle('Saw'))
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
  addSource(p, b, 'osc', { name: 'Driver', ratio: 2 }, m, { depth: 12 })
  insert(p, null, 'echo', { mix: 27 })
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

const opposite = (blend) => {
  const sine = cycle('Sine')
  return { blend, rows: [{ at: 0, frames: spaced([sine, sine.map((v) => -v)]) }] }
}

test('opposite phases cancel only when crossfading and each switch has one boundary', () => {
  const { p, m } = table()
  const sine = wave(m, 0)
  const negative = sine.map((v) => -v)
  for (const blend of ['linear', 'step', 'spectral', 'aligned']) {
    m.cycles = opposite(blend)
    validate(p)
    assert.ok(difference(wave(m, 0), sine) < 1e-5)
    assert.ok(difference(wave(m, 100), blend === 'aligned' ? sine : negative) < 1e-5)
    const middle = wave(m, 50)
    if (blend === 'linear') assert.ok(middle.every((v) => Math.abs(v) < 1e-7))
    if (blend === 'step') {
      assert.deepEqual(middle, sine)
      assert.equal(difference(wave(m, 50.001), negative), 0)
    }
    if (blend === 'spectral') {
      assert.ok(Math.abs(middle[128]) < 2e-6)
      assert.ok(Math.abs(Math.abs(middle[0]) - 1) < 1e-5)
      const forward = wave(m, 36.7)
      m.cycles.rows[0].frames.reverse().forEach((p, i) => (p.at = i))
      assert.ok(difference(forward, wave(m, 63.3)) < 1e-6)
    }
    if (blend === 'aligned') assert.ok(difference(middle, sine) < 1e-5)
  }
})

test('a row has its own knots and a single wave can fill a whole row', () => {
  const { m, p } = table()
  const a = cycle('Sine')
  m.cycles = {
    blend: 'linear',
    rows: [
      {
        at: 0.2,
        frames: [
          { at: 0.1, samples: a },
          { at: 0.7, samples: a.map((x) => -0.5 * x) }
        ]
      },
      { at: 0.8, frames: spaced([a.map((x) => 0.5 * x)]) }
    ]
  }
  validate(p)
  const full = wave(m, 0)
  for (const [x, y, amp] of [
    [0, 0, 1],
    [70, 20, -0.5],
    [50, 0, 0],
    [70, 50, 0],
    [13, 80, 0.5],
    [100, 100, 0.5],
    [30, 90, 0.5]
  ]) {
    assert.ok(
      difference(
        wave({ ...m, row: y }, x),
        full.map((v) => v * amp)
      ) < 1e-5
    )
  }
})

test('voice spread picks independent X and Y positions and the frame headphones lock both', () => {
  const { p, m } = table()
  m.cycles = {
    blend: 'spectral',
    rows: [
      { at: 0, frames: spaced([cycle('Sine'), cycle('Square')]) },
      { at: 1, frames: spaced([cycle('Triangle'), cycle('Saw')]) }
    ]
  }
  Object.assign(m, {
    seek: 50,
    row: 50,
    unison: 2,
    stereo: 100,
    scatter: 0,
    detune: 0,
    spreadX: 50,
    spreadY: 50
  })
  const live = play(p)
  const original = play(p)
  const collapsed = copy(p)
  Object.assign(collapsed.parts[0].sources[0], { spreadX: 0, spreadY: 0 })
  const locked = (seek, row) => {
    const q = copy(collapsed)
    Object.assign(q.parts[0].sources[0], { seek, row })
    return play(q, m)
  }
  const frame = locked(0, 100)
  const { post, samples, right } = live(1413)
  original(1413)
  frame(1413)
  assert.ok(difference(samples, right) > 0.1)
  const flat = play(collapsed)(1413)
  assert.deepEqual(flat.samples, flat.right)
  for (const key of ['spreadX', 'spreadY']) {
    const q = copy(p)
    q.parts[0].sources[0][key] = 0
    const trial = play(q)(1413)
    assert.ok(difference(samples, trial.samples) > 0.01, key)
  }
  post({ type: 'listen', id: m.id, band: 'frame', index: 2 })
  for (const run of [live, frame, original]) run(2417)
  const tapped = live(2087),
    same = frame(2087)
  original(2087)
  for (const channel of ['samples', 'right'])
    assert.ok(difference(tapped[channel], same[channel]) < 1e-6, channel)
  post({ type: 'listen', id: '' })
  live(1408)
  original(1408)
  const back = live(1217),
    normal = original(1217)
  assert.deepEqual(back.samples, normal.samples)
  assert.deepEqual(back.right, normal.right)
})

test('a held note can cross rows in either direction, bend time and follow the song', () => {
  const { p, b, m } = table()
  Object.assign(m, { clock: 0, seek: 90, row: 10, end: 10, endRow: 90, time: 100 })
  const locate = (ms) => {
    const head = play(p)(ms * 48).info().scan[m.id]
    return ['seek', 'row'].map((k) => +head[k].toFixed(5))
  }
  assert.deepEqual(locate(25), [70, 30])
  assert.deepEqual(locate(180), [10, 90])
  m.curve = 34
  assert.ok(locate(25)[0] < 70)
  m.curve = 0
  b.amp.duration = 200
  assert.deepEqual(locate(50), [70, 30])
  m.clock = 2
  assert.deepEqual(locate(125), [30, 70])
  m.sync = 1
  p.seq.bpm = 60
  assert.deepEqual(locate(150), [30, 70])
  assert.deepEqual(locate(350), [70, 30])
})

test('reverse swaps the sounding endpoints while the macro and frame audition stay in place', () => {
  const { p, m } = table()
  m.cycles = {
    blend: 'spectral',
    rows: [
      { at: 0, frames: spaced([cycle('Sine'), cycle('Saw')]) },
      { at: 1, frames: spaced([cycle('Triangle'), cycle('Square')]) }
    ]
  }
  Object.assign(m, { clock: 0, reverse: 1, seek: 4, row: 11, end: 44, endRow: 27, time: 100 })
  const reach = addMod(p, 'macro', 'Reach', { value: 79 })
  route(p, reach, m, 'end', 54)
  route(p, reach, m, 'endRow', 60)
  const backwards = play(p)(5600)
  const still = play(p)(1200).info().scan[m.id]
  assert.ok(Math.abs(still.seek - (86.66 * 0.75 + 4 * 0.25)) < 1e-5)
  assert.ok(Math.abs(still.row - (74.4 * 0.75 + 11 * 0.25)) < 1e-5)
  assert.equal(backwards.info().scan[m.id].seek, 4)
  const audible = copy(p)
  audible.links = []
  Object.assign(audible.parts[0].sources[0], {
    reverse: 0,
    seek: 86.66,
    row: 74.4,
    end: 4,
    endRow: 11
  })
  const literal = play(audible)(5600)
  assert.ok(difference(backwards.samples, literal.samples) < 1e-6)
  const preview = (p) => play(p, m, 'frame')(5600).samples
  assert.deepEqual(preview(p), preview(audible))
})

test('a loop returns directly to its first wave, skipping the middle on the way home', () => {
  const { p, m } = table()
  const sine = cycle('Sine')
  const soft = sine.map((v) => v * 0.01)
  m.cycles = { blend: 'linear', rows: [{ at: 0, frames: spaced([soft, sine, soft]) }] }
  Object.assign(m, { clock: 1, seek: 0, end: 100, time: 100, fade: 20 })
  const samples = play(p, m)(12000).samples
  const peak = (a, b) => Math.max(...samples.slice(48 * a, 48 * b).map(Math.abs))
  for (const t of [0, 100]) {
    const middle = peak(t + 37, t + 43)
    assert.ok(middle > 0.1)
    assert.ok(peak(t + 84, t + 100) < middle * 0.012)
  }
})

test('unison, a looping table and a moving return survive a split host buffer', () => {
  const { p, m } = table()
  Object.assign(m, {
    clock: 1,
    time: 37,
    fade: 19,
    curve: -24,
    unison: 4,
    spreadX: 26,
    wander: 2,
    width: 16
  })
  const whole = play(p)(6524)
  const split = play(p)
  for (let at = 0; at < whole.samples.length; ) {
    const size = Math.min(13 + (at % 117), whole.samples.length - at)
    const block = split(size)
    for (const ch of ['samples', 'right']) {
      assert.ok(difference(block[ch], whole[ch].subarray(at, at + size)) < 1e-6)
    }
    at += size
  }
})

test('a spectral frame can exceed unity without a level jump, and bad tables fail closed', () => {
  const { p, m } = table()
  const sine = cycle('Sine')
  const frame = { at: 0, samples: sine }
  const rows = [{ at: 0, frames: [frame] }]
  const peak = sine.map((v, i) => (i === 0 ? 1.2 : v))
  m.cycles = { blend: 'spectral', rows: [{ at: 0, frames: spaced([peak]) }] }
  validate(p)
  const half = wave(m, 0)
  assert.ok(
    difference(
      half,
      wave({ ...m, cycles: spaced([peak.map((v) => 0.5 * v)]) }, 0).map((v) => v * 2)
    ) < 1e-6
  )
  for (const cycles of [
    { blend: 'phasey', rows },
    { blend: 'spectral', rows: [] },
    { blend: 'step', rows: [...rows, ...rows] },
    { blend: 'step', rows: [{ at: 0.9, frames: [] }] },
    {
      blend: 'linear',
      rows: [...rows, { at: 1, frames: spaced(Array(limits.tableFrames).fill(sine)) }]
    },
    { blend: 'aligned', rows: [{ at: 1, frames: spaced([sine.map(() => 1.1)]) }] }
  ]) {
    m.cycles = cycles
    assert.throws(() => validate(p))
  }
})

test('a longer cycle keeps its pitch and resolution through drawing, blending and transfer', () => {
  for (const n of [64, 128, 256, 512, 1024, 2048]) {
    const a = cycle('Sine', n)
    assert.equal(a.length, n)
    const bins = math.cycleSpectrum(a)
    assert.equal(bins.length, n)
    assert.ok(Math.abs(bins[3] + 0.5) < 1e-6)
    assert.ok(difference(a, fitCycle(cycle('Sine'), n)) < 3e-6)
    assert.ok(difference(a, normalize(a.map((x) => x * 0.5 + 0.1))) < 3e-6)
    assert.deepEqual(readPeriod(Float32Array.from(a), 0, 100, n), a)
    const b = cycle('Triangle', n)
    for (const mode of ['linear', 'spectral', 'aligned', 'step']) {
      const out = blend(spaced([a, b]), 0.33, mode)
      assert.equal(out.length, n)
      assert.ok(smooth(out).every(Number.isFinite))
    }
    line(a, { index: n - 1, value: 1 }, { index: n, value: -1 })
    assert.equal(a[n - 1], 1)
    assert.equal(a[0], -1)
    if (n > limits.cycleSamples)
      assert.equal(a[limits.cycleSamples - 1], cycle('Sine', n)[limits.cycleSamples - 1])
  }
})

test('the waveform reads both positions for each unison member across uneven rows', () => {
  const { m, p } = table()
  const n = limits.tableSamples
  const rows = [0, 0.22, 0.57, 1].map((at, r) => ({
    at,
    frames: Array.from({ length: 5 + r }, (_, i) => ({
      at: i / (4 + r),
      samples: Array.from(
        { length: n },
        (_, j) => 0.76 * Math.sin(2 * Math.PI * (((i + 2) * j) / n + 0.123 * r))
      )
    }))
  }))
  const b = new Float32Array(128)
  const rate = 48000
  Object.assign(m, { seek: 52, row: 33, phase: 0, width: 0, cycles: { blend: 'spectral', rows } })
  const stack = { unison: 5, spreadX: 48, spreadY: 33, stereo: 0 }
  const separate = { groupClock: 3, groupSeek: 92, groupRow: 89 }
  for (const settings of [
    { seek: 0, row: 0 },
    { seek: 52, row: 33 },
    { seek: 25, row: 22 },
    { seek: 100, row: 100 },
    { seek: 11, row: 7, ...separate },
    { ...stack, groupSpreadX: 65, groupSpreadY: 51 },
    { groupSeek: 12, groupRow: 8 }
  ]) {
    Object.assign(m, settings)
    if (m.groupClock === 3) m.cycles.group = [3, 5]
    validate(p)
    const expected = math.waveform({ tone: m, rate, key: 60 }).samples.slice()
    const player = engine(rate)
    player.message({ type: 'program', patch: p })
    player.message({ type: 'listen', id: m.id })
    player.message({ type: 'on', key: 60, id: 'probe', v: 127 })
    player.render(b, new Float32Array(b.length))
    const scale = Math.max(...b.slice(10)) / Math.max(...expected.slice(10, b.length))
    assert.ok(scale > 0)
    assert.ok(b.every((v, i) => i < 10 || Math.abs(v - expected[i] * scale) < 1e-5))
  }
})

test('history shares unchanged periods, keeping the other side and the source editable', () => {
  const { p, m } = table()
  const [source] = m.cycles.rows[0].frames
  const session = new Session(p)
  const frame = (state, i = 0) => state.parts[0].sources[0].cycles.rows[0].frames[i]
  const current = session.byId.get(m.id)
  const original = frame(session.p).samples
  assert.ok(Object.isFrozen(original))
  assert.notEqual(source.samples, original)
  assert.ok(!Object.isFrozen(source.samples))
  session.begin('Move')
  session.update(current, 'seek', 38)
  session.finish()
  const last = () => session.state.past.at(-1).p
  assert.equal(frame(last()).samples, original)
  session.reshape(current, ({ rows }) => {
    const wave = rows[0].frames[0]
    wave.samples = wave.samples.slice()
    line(wave.samples, { index: 3, value: -0.89 }, { index: 9, value: 0.62 })
  })
  const after = frame(session.p).samples
  assert.equal(frame(last(), 1).samples, frame(session.p, 1).samples)
  assert.equal(frame(last()).samples, original)
  assert.notDeepEqual(after, original)
  session.undo()
  assert.equal(frame(session.p).samples, original)
  session.undo(true)
  assert.equal(frame(session.p).samples, after)
  assert.deepEqual(frame(session.other).samples, original)
})
