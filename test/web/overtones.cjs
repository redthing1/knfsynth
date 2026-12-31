'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { error } = require('./support/partials.cjs')
const { play } = require('./support/stereo.cjs')
const { ringPart } = require('../../src/editor/model/capture.js')
const { addPart, addPad } = require('../../src/editor/model/compose.js')
const { build, create } = require('../../src/editor/model/create.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { cycleBank, resonatorBank, tableBank } = require('../../src/editor/model/overtones.js')
const { spaced } = require('../../src/editor/model/wavetable.js')
const { defs, limits, orbitRead } = require('../../src/knf/patch/catalog.js')

const wave = (...tones) =>
  Array.from({ length: 512 }, (_, i) =>
    tones.reduce(
      (x, [h, a, phase = 0]) => x + a * Math.cos(2 * Math.PI * ((i * h) / 512 + phase)),
      0
    )
  )

function instrument(kind, settings) {
  const p = build('Period')
  const b = addPart(p, kind, 'Tone', '', settings, { a: 0.1, d: 0.1, s: 100 })
  return { p, m: b.sources[0] }
}

function compare(source, settings, limit, frames = 4096) {
  const bank = instrument('bank', settings)
  const a = play(source.p)(frames)
  const b = play(bank.p)(frames)
  for (const channel of ['samples', 'right']) {
    const delta = error(a[channel], b[channel])
    assert.ok(delta < limit, channel + ' relative error ' + delta)
  }
}

test('A chosen frame retains phase, Odd, the selected range and tuning at the played key', () => {
  const body = wave([1, 0.51, 0.49], [2, 0.31, -0.49], [4, 0.18])
  const other = wave([1, 0.2])
  const rows = [
    { at: 0, frames: spaced([other]) },
    { at: 1, frames: spaced([other, body]) }
  ]
  for (const blend of ['linear', 'aligned']) {
    const source = instrument('table', {
      cycles: { blend, rows, group: [3, 6] },
      row: 100,
      seek: 100,
      phase: 17,
      odd: 35,
      pan: -29,
      width: 0,
      pitch: -2,
      cents: 23,
      ratio: 1.5,
      offsetHz: -0.3
    })
    const result = tableBank(source.m, 1, 1, 48)
    assert.equal(result.partials.points.length, 1)
    assert.deepEqual(result.partials.group, [0, 0, 1, 1, 1, 1])
    assert.equal(result.partials.points[0].levels[1], 0.2015)
    assert.equal(result.cycles, undefined)
    compare(source, result, 0.00005)
  }
})

test('a fractional comb interval moves the phase as well as the level of each partial', () => {
  const frame = wave([1, 0.52], [3, 0.37, -0.44], [7, 0.16])
  for (const odd of [-85, 100]) {
    const source = instrument('table', {
      cycles: spaced([frame]),
      phase: 46,
      width: 0,
      odd,
      combStep: 3.5
    })
    compare(source, tableBank(source.m, 0, 0, 48), 0.00005)
  }
})

test('Manual spectral travel follows the phase arc. Step holds up to the midpoint.', () => {
  const frames = spaced([wave([1, 0.6]), wave([1, 0.5, 0.47])])
  const source = instrument('table', {
    cycles: { blend: 'linear', rows: [{ at: 0, frames }] },
    width: 0
  })
  for (const blend of ['linear', 'spectral', 'step']) {
    source.m.cycles.blend = blend
    source.m.seek = 50
    const result = tableBank(source.m, 0)
    assert.equal(result.seek, 50)
    assert.equal(result.clock, 3)
    compare(source, result, 0.005)
  }
})

test('A row follows the reversed scan and blends its loop endpoints without retracing', () => {
  const frames = spaced([
    wave([1, 0.43, 0.1], [2, 0.28]),
    wave([1, 0.34, -0.3], [3, 0.34]),
    wave([1, 0.61], [5, 0.28, 0.4])
  ])
  frames[1].at = 0.28
  const cycles = { blend: 'spectral', rows: [{ at: 0, frames }] }
  for (const clock of [0, 1, 2]) {
    const source = instrument('table', {
      cycles,
      width: 0,
      seek: 7,
      end: 90,
      reverse: 1,
      curve: 46,
      clock,
      time: 160,
      sync: 1,
      fade: 14
    })
    const result = tableBank(source.m, 0)
    assert.equal(result.time, 160)
    assert.equal(result.seek, 0)
    assert.equal(result.clock, clock)
    assert.equal(result.sync, 1)
    compare(source, result, 0.01, 19000)
  }
})

test('A scan starting on a Step boundary changes immediately and a hard loop rejoins', () => {
  const frames = spaced([wave([1, 0.25]), wave([1, 0.75])])
  const cycles = { blend: 'step', rows: [{ at: 0, frames }] }
  const source = instrument('table', { cycles, seek: 50, clock: 1, time: 400, fade: 0 })
  const { points } = tableBank(source.m, 0).partials
  assert.equal(points[0].levels[0], 0.25)
  assert.ok(points[1].at < 0.01 && points[1].levels[0] === 0.75)
  assert.equal(points.at(-1).at, 1)
  assert.deepEqual(points.at(-1).levels, points[0].levels)
})

test('A single Orbit period carries its pitch and level without the recording', () => {
  const source = instrument('take', {
    asset: { id: 'deep' },
    clock: orbitRead,
    start: 85,
    end: 11,
    seek: 38,
    level: 62,
    pan: 28,
    root: 69,
    track: 0,
    pitch: -3,
    cents: 1200 * Math.log2(375 / 440) + 300
  })
  const { m } = source
  const key = math.hz(48)
  const view = math.orbit(m, media.frames.get(m.asset.id), key, 48000)
  const frame = {
    samples: Array.from(view.cycle.subarray(0, -1)),
    transpose: 12 * Math.log2(view.hz / key),
    level: m.level,
    pan: m.pan
  }
  const result = cycleBank(frame)
  frame.samples.fill(0)
  assert.equal(result.asset, undefined)
  assert.equal(result.partials.points.length, 1)
  compare(source, result, 0.001)
})

test('The drawing fits the bank limits with one shared gain and no foldback', () => {
  const frames = spaced(
    Array.from({ length: 65 }, (_, i) => wave([1, i % 2 ? 1.2 : 0.6], [128, 0.18], [160, 0.36]))
  )
  const source = instrument('table', { cycles: frames, level: 50, time: 25000, clock: 0 })
  const result = tableBank(source.m, 0)
  validate(instrument('bank', result).p)
  const { points, offsets } = result.partials
  assert.equal(points.length, limits.frames)
  assert.equal(offsets.length, limits.partials)
  assert.equal(result.time, defs.bank.time.max)
  assert.ok(Math.abs(result.level - 60) < 0.0001)
  assert.equal(points[0].levels[0], 0.5)
  assert.equal(points[0].levels.at(-1), 0.15)
  assert.throws(() => cycleBank({ samples: wave([160, 0.5]) }), /No clear harmonics/)
  assert.throws(() => cycleBank({ samples: frames[0].samples, transpose: 60 }), /Transpose/)
})

test('Each mode becomes one bar with the played pitch, signed strike and damped ring', () => {
  const shell = create('body', 'n1', 'Shell', {
    mode: 2,
    tune: 316,
    key: 35,
    strikeMap: 1,
    position: 72,
    mallet: 14,
    press: 53,
    partner: 4,
    interval: 7,
    felt: 52
  })
  shell.modes.cents = [3, 58, -75, 199, 54, -92, 101, -222]
  shell.modes.lengths = [1.1, 0.25, 0.58, 2, 1.2, 1.5, 0.83, 2.7]
  shell.modes.levels[3] = 0

  for (const partner of [false, true]) {
    const rows = math.resonances(shell, 52, partner)
    const { p, m } = instrument('bank', resonatorBank(shell, { key: 52, partner }))
    validate(p)
    const { fundamental, ratios } = math.partials(m, 52)
    const { points, offsets, rings } = m.partials
    assert.equal(points.length, 1)
    assert.equal(offsets.length, rows.length)
    assert.ok(partner ? offsets[0] === 0 : offsets[0] > 0)
    for (const [i, row] of rows.entries()) {
      const hz = fundamental * ratios[i]
      assert.ok(Math.abs(1200 * Math.log2(hz / row.frequency)) < 1e-6)
      assert.equal(points[0].levels[i], row.level)
      assert.equal(points[0].phases[i], row.strike < 0 ? 0.25 : -0.25)
      assert.equal(rings[i], row.duration)
    }
  }
})

test('a resonator carries the same Air and a fresh copy of its ring selection to Partials', () => {
  const shell = create('body', 'n1', 'Shell', { air: 53, airWidth: 97 })
  assert.ok(resonatorBank(shell).partials.group.every(Boolean))
  shell.modes.group = [0, 1, 1, 0, 1, 0, 0, 1]
  const bank = resonatorBank(shell)
  assert.deepEqual(bank.partials.group, shell.modes.group)
  assert.notEqual(bank.partials.group, shell.modes.group)
  assert.equal(bank.air, 53)
  assert.equal(bank.airWidth, 97)
})

test('Opposite octave stops share a single anchor and out-of-range patterns fail', () => {
  const m = create('body', 'n1', 'Shell', { tune: 103.1, key: 42 })
  m.modes.cents[0] = 1200
  m.modes.cents[1] = -1200
  const { partials } = resonatorBank(m, { key: 42 })
  assert.ok(Math.abs(partials.offsets[0] - 1200) < 1e-8)
  assert.ok(Math.abs(partials.offsets[1] + 1200) < 1e-8)

  m.stretch = -10
  assert.throws(() => resonatorBank(m, { key: 42 }), /tuning range/)
  m.stretch = 0
  m.decay = 0.5
  assert.throws(() => resonatorBank(m, { key: 42 }), /ring times/)
  m.decay = 6400
  m.modes.lengths[0] = 3
  assert.throws(() => resonatorBank(m, { key: 42 }), /ring times/)
  m.modes.levels.fill(0)
  assert.throws(() => resonatorBank(m, { key: 42 }), /No clear modes/)
})

test('A copied body keeps its pitch on a retuned pad and is free to ring past the hit', () => {
  const p = build('Drum', 'Drum')
  const pad = addPad(p, 'Bell', 38)
  pad.note = 51
  p.main.tune = -3
  const shell = create('body', 'shell', 'Bell', { tune: 365, key: 100, decay: 790 })
  shell.modes.lengths[2] = 3
  shell.modes.levels[2] = 0
  const oldPitch = pad.note + p.main.tune + 7
  const rows = math.resonances(shell, oldPitch)
  const part = ringPart({ p, pad: pad.id }, shell, oldPitch)
  validate(p)
  const { fundamental } = math.partials(part.sources[0], pad.note + p.main.tune)
  assert.ok(Math.abs(fundamental - rows[0].frequency) < 1e-5)
  assert.equal(part.pad, pad.id)
  assert.equal(part.amp.s, 100)
  assert.equal(
    part.amp.length,
    Math.ceil(Math.max(...rows.filter((r) => r.level).map((r) => r.duration)))
  )
  assert.ok(part.amp.length > 450)
})
