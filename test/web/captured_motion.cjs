'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { library } = require('./setup.cjs')
const {
  motionTrace,
  motionContour,
  hitCuts,
  recordedHits
} = require('../../src/editor/model/captured_motion.js')
const { sampleCut } = require('../../src/editor/model/wavetable.js')
const { contourChoice } = require('../../src/editor/model/choices.js')
const { Session } = require('../../src/editor/model/session.js')
const { copy } = require('../../src/editor/model/patch.js')
const { validate } = require('../../src/editor/model/material.js')
const { limits } = require('../../src/knf/patch/catalog.js')

test('Hit cuts keep quiet attacks and meet on adjacent frames', () => {
  for (const rate of [44100, 48000, 96000]) {
    const samples = new Float32Array(rate)
    const take = { samples, rate }
    assert.deepEqual(hitCuts(take), [])
    samples[0] = 1
    assert.deepEqual(hitCuts(take), [])
    samples[rate / 4] = 0.09
    samples[rate / 2] = 0.55
    samples[rate / 2 + 20] = -0.9
    const cuts = hitCuts(take)
    assert.equal(cuts.length, 3)
    const strokes = cuts.map(({ start, end }) => sampleCut(samples, start, end))
    assert.deepEqual(
      strokes.map((stroke) => Math.max(...stroke)),
      [1, samples[rate / 4], samples[rate / 2]]
    )
    let at = 0
    for (const stroke of strokes) {
      assert.equal(stroke.byteOffset, at)
      at += stroke.byteLength
    }
    assert.equal(at, samples.byteLength)
  }
})

test('A bass sustain is one hit, a clap starts before its loudest burst', () => {
  for (const rate of [22050, 44100, 96000]) {
    const samples = new Float32Array(rate)
    assert.throws(() => recordedHits({ samples, rate }), /sound/)
    for (let i = 0; i < rate; i++) samples[i] = 0.22 * Math.sin((2 * Math.PI * 55 * i) / rate)
    const attack = () => recordedHits({ samples, rate }).hits
    assert.equal(attack().length, 1)
    const tick = (ms, v) => (samples[Math.round((ms * rate) / 1000)] += v)
    tick(215, 0.35)
    tick(240, 0.69)
    tick(649, 0.32)
    const hits = attack()
    assert.equal(hits.length, 3)
    assert.ok(Math.abs(hits[1].at - 215) < 2)
    assert.ok(Math.abs(hits[2].at - 649) < 2)
    assert.ok(hits[1].level > hits[2].level)
  }
})

function wave(rate, secs, freq, fn, amplitude = (t) => 1) {
  let p = 0
  const samples = Float32Array.from({ length: Math.round(rate * secs) }, (_, i) => {
    const t = i / rate
    p += (freq * 2 ** (fn(t) / 12)) / rate
    return (
      (0.47 * Math.sin(2 * Math.PI * p) +
        0.23 * Math.sin(4 * Math.PI * p) +
        0.16 * Math.sin(6 * Math.PI * p)) *
      amplitude(t)
    )
  })
  return { samples, rate }
}

test('level keeps the body and relative accents, transient favours the edge', () => {
  const take = wave(
    48000,
    0.55,
    192,
    () => 0,
    (t) => (t < 0.22 ? 0.5 : t > 0.3 && t < 0.42 ? 1 : 0)
  )
  const level = motionTrace(take, 'Level'),
    hit = motionTrace(take, 'Transient')
  const peak = (tr, from, to) =>
    Math.max(
      ...tr.points.filter((p) => p.at * tr.time >= from && p.at * tr.time < to).map((p) => p.level)
    )
  for (const tr of [level, hit]) {
    assert.equal(tr.time, 550)
    assert.ok(peak(tr, 0, 25) > 0.45 && peak(tr, 0, 25) < 0.6)
    assert.ok(peak(tr, 280, 296) < 0.05)
    assert.ok(peak(tr, 300, 335) > 0.99)
    const { held } = motionContour(tr, 8).line
    assert.equal(held.length, 8)
    assert.equal(held[0].at, 0)
    assert.equal(held.at(-1).at, 1)
    assert.ok(held.some((p) => p.level > 0.9 && p.at * tr.time < 315))
  }
  assert.ok(peak(level, 120, 180) > 0.46)
  assert.ok(peak(hit, 120, 180) < 0.24)
})

test('glide keeps the played interval and resting pitch across sample rates', () => {
  const down = (t) => 8 * Math.max(0, 1 - t / 0.22)
  for (const [freq, rate] of [
    [50, 44100],
    [125, 48000],
    [330, 96000]
  ]) {
    const tr = motionTrace(wave(rate, 0.4, freq, down), 'Pitch')
    assert.ok(Math.abs(tr.home - 69 - 12 * Math.log2(freq / 440)) < 0.04)
    assert.ok(tr.depth > 7.2 && tr.depth <= 8.01)
    for (const p of tr.points.slice(1, -1))
      assert.ok(Math.abs((2 * p.level - 1) * tr.depth - down(0.4 * p.at)) < 0.24)
    const { held, release } = motionContour(tr).line
    assert.ok(held.length <= 7)
    assert.equal(held.at(-1).level, 0.5)
    assert.equal(release.at(-1).level, 0.5)
  }
})

test('pitch keeps real vibrato and interval changes without following a brief overtone', () => {
  const oct = (length) =>
    motionTrace(
      wave(44100, 0.6, 200, (t) => (t >= 0.16 && t < 0.16 + length ? 12 : 0)),
      'Pitch'
    )
  assert.throws(() => oct(0.017), /Steady pitch/)
  assert.ok(Math.abs(oct(0.14).depth - 12) < 0.02)
  const vibrato = motionTrace(
    wave(48000, 1, 220, (t) => 0.25 * Math.sin(10 * Math.PI * t)),
    'Pitch'
  )
  assert.ok(Math.abs(vibrato.depth - 0.25) < 0.01)
  assert.ok(motionContour(vibrato).line.held.length <= limits.frames)
})

test('a fast kick keeps its dive, a steady tone revealing lower harmonics has no dive', () => {
  const rate = 48000
  const kick = wave(rate, 0.35, 48, (t) => 27 * Math.max(0, 1 - t / 0.065) ** 2)
  const sweep = motionTrace(kick, 'Pitch')
  assert.ok(sweep.depth > 22 && sweep.depth < 28)
  assert.ok(sweep.points.filter((p) => p.at > 0.3).every((p) => Math.abs(p.level - 0.5) < 0.02))

  const samples = Float32Array.from({ length: rate }, (_, i) => {
    const t = i / rate
    const a = 2 * Math.PI * 110 * t
    return (
      0.45 * Math.sin(4 * a) +
      0.32 * Math.sin(2 * a) * Math.min(1, t * 8) +
      0.31 * Math.sin(a) * Math.min(1, t * 3)
    )
  })
  assert.throws(() => motionTrace({ samples, rate }, 'Pitch'), /No clear pitch|Steady pitch/)
})

test('no invented motion from a silent cut, steady tone or noise', () => {
  const rate = 48000
  const take = { rate, samples: new Float32Array(rate / 3) }
  for (const type of ['Level', 'Transient']) assert.throws(() => motionTrace(take, type), /sound/)
  assert.throws(
    () =>
      motionTrace(
        wave(rate, 0.3, 330, () => 0),
        'Pitch'
      ),
    /Steady pitch/
  )
  let seed = 7
  for (let i = 0; i < take.samples.length; i++)
    take.samples[i] = (seed = (Math.imul(1664525, seed) + 1013904223) | 0) / 2147483648
  assert.throws(() => motionTrace(take, 'Pitch'), /No clear pitch/)
})

test('a wired bend auditions and commits the same ordinary curve and route in one edit', () => {
  const s = new Session(library.get('init').open().patch)
  const m = s.p.parts[0].sources[0]
  const before = copy(s.p)
  const trace = motionTrace(
    wave(48000, 0.48, 290, (t) => 6 * Math.max(0, 1 - t / 0.2)),
    'Pitch'
  )
  const curve = motionContour(trace)
  const choice = contourChoice(s, curve, { m, key: 'pitch' }, trace.depth, true)
  const preview = choice.hear()
  assert.deepEqual(s.p, before)
  const source = choice.commit()
  assert.deepEqual(s.p, preview.patch)
  assert.equal(source.time, 480)
  const link = s.p.links.at(-1)
  assert.equal(link.from, source.id)
  assert.equal(link.scale, 1)
  assert.equal(link.amount, trace.depth)
  const level = motionContour(
    motionTrace(
      wave(44100, 0.21, 110, () => 0),
      'Level'
    ),
    4
  )
  const next = contourChoice(s, level, { m: source })
  assert.deepEqual(next.hear().patch.mods.at(-1).line, level.line)
  next.commit()
  assert.equal(source.time, 480)
  assert.deepEqual(source.line, level.line)
  assert.deepEqual(s.p.links.at(-1), link)
  validate(s.p)
  s.undo()
  assert.deepEqual(s.p, preview.patch)
  s.undo()
  assert.deepEqual(s.p, before)
  const detached = contourChoice(s, level).commit()
  assert.equal(detached.time, 210)
  assert.equal(s.p.links.length, before.links.length)
})
