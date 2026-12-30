'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { error } = require('./support/partials.cjs')
const { play } = require('./support/stereo.cjs')
const { addPart } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { cycleBank, tableBank } = require('../../src/editor/model/overtones.js')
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
