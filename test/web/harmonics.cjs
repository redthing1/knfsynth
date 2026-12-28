'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math, library } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const {
  angle,
  amplitude,
  brush,
  spectrumOf,
  levelAt,
  isolate
} = require('../../src/editor/model/harmonics.js')
const { cycle, spaced } = require('../../src/editor/model/wavetable.js')
const { validate } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')

const near = (x, y, tolerance = 1e-4) => assert.ok(Math.abs(x - y) < tolerance, x + ' vs ' + y)
const sinusoid = (k, i, n) => Math.sin((2 * Math.PI * k * i) / n)

test('audible bins round-trip through the same transform as playback', () => {
  for (const length of [64, 128, 256, 512, 1024, 2048]) {
    const clean = Array.from(
      { length },
      (_, i) => 0.68 * sinusoid(2, i, length) + 0.12 * sinusoid(length / 2 - 1, i, length)
    )
    const source = clean.map((x, i) => x + 0.1 + (i % 2 ? -0.04 : 0.04))
    const bins = math.cycleSpectrum(source).slice()
    const restored = math.cycleFromSpectrum(bins)
    assert.ok(difference(clean, restored) < 5e-7)
    const frames = spaced([source])
    const edit = brush(frames, 0)
    edit.draw(angle, 2, 90)
    edit.apply(frames)
    const changed = frames[0].samples
    const expected = source.map(
      (x, i) => x + 0.68 * (Math.cos((4 * Math.PI * i) / length) - sinusoid(2, i, length))
    )
    assert.ok(difference(expected, changed) < 5e-7)
  }
})

test('a group keeps its internal balance as the brush tapers across its neighbours', () => {
  const p = library.get('swivel').open().patch
  const row = p.parts[0].sources[0].cycles.rows[2].frames
  const waves = row.map((f) => spectrumOf(f.samples))
  const edit = brush(row, 5, 3)
  edit.move(amplitude, 6, 9, -6)
  edit.apply(row)
  edit.move(amplitude, 6, 9, -18)
  edit.apply(row)
  for (const [i, f] of row.entries()) {
    const before = waves[i],
      now = spectrumOf(f.samples)
    const weight = Math.abs(i - 5) > 3 ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * (i - 5)) / 4)
    const level = 20 * Math.log10(1 - weight + weight * 10 ** (-18 / 20))
    if (!weight) assert.equal(f.samples, before.samples)
    for (let h = 1; h <= 14; h++) {
      const change = h >= 6 && h <= 9 ? level : 0
      near(levelAt(now, h) - levelAt(before, h), change, 0.001)
    }
  }
  edit.move(amplitude, 6, 9, 0)
  edit.apply(row)
  for (const [i, f] of row.entries()) assert.equal(f.samples, waves[i].samples)
  validate(p)
})

test('a new harmonic defaults to sine and the headroom limit leaves untouched bins alone', () => {
  const levels = spaced([cycle('Sine')])
  const paint = brush(levels, 0)
  for (let i = 2; i <= 10; i++) paint.draw(amplitude, i, 0)
  paint.apply(levels)
  const wave = spectrumOf(levels[0].samples)
  near(wave.energy, 1)
  near(wave.level(1), 1)
  for (let i = 2; i <= 10; i++) {
    near(wave.phase(i), 0)
    near(wave.level(i), 1 / 3)
  }
  const silence = brush(levels, 0)
  silence.move(amplitude, 2, 10, amplitude.min)
  silence.apply(levels)
  assert.ok(difference(levels[0].samples, cycle('Sine')) < 5e-7)
})

test('a full row can have its phase turned without changing its levels or the other side', () => {
  const s = new Session(library.get('swivel').open().patch)
  const source = s.p.parts[0].sources[0]
  const original = structuredClone(source.cycles)
  const patch = s.p
  const frames = source.cycles.rows[1].frames
  const press = brush(frames, 3, Infinity)
  s.begin('Turn')
  for (const turn of [-50, 50, 90]) {
    press.move(angle, 2, 12, turn)
    s.reshape(source, (t) => press.apply(t.rows[1].frames))
  }
  s.finish()
  assert.equal(s.p, patch)
  const changed = structuredClone(source.cycles)
  assert.deepEqual(changed.rows[0], original.rows[0])
  for (const [i, f] of frames.entries()) {
    const x = spectrumOf(original.rows[1].frames[i].samples)
    const y = spectrumOf(f.samples)
    for (let h = 1; h < x.size; h++) near(x.level(h), y.level(h), 5e-7)
    for (const h of [2, 3, 7, 11]) near(Math.sin(((y.phase(h) - x.phase(h)) * Math.PI) / 180), 1)
  }
  validate(s.p)
  s.undo()
  assert.deepEqual(s.p.parts[0].sources[0].cycles, original)
  s.undo(true)
  assert.deepEqual(s.p.parts[0].sources[0].cycles, changed)
  assert.deepEqual(s.other.parts[0].sources[0].cycles, original)
})

test('isolating a band leaves the held note, its scan and stereo returns untouched', () => {
  const p = library.get('swivel').open().patch
  const m = p.parts[0].sources[0]
  const samples = m.cycles.rows[1].frames[6].samples
  const reference = structuredClone(p)
  const cut = isolate(samples, 3, 9, false)
  const heard = spectrumOf(cut.rows[0].frames[0].samples)
  const original = spectrumOf(samples)
  for (let i = 1; i < heard.size; i++)
    near(heard.level(i), i >= 3 && i <= 9 ? original.level(i) : 0, 2e-7)

  const source = reference.parts[0].sources[0]
  source.cycles = cut
  const audition = play(p),
    full = play(p),
    band = play(reference, source)
  const { post } = audition(1251)
  full(1251)
  band(1251)
  const listen = (cycle) => post({ type: 'listen', id: m.id, cycle })
  listen(isolate(samples, 1, 1, true))
  for (const run of [audition, full, band]) run(1319)
  listen(cut)
  for (const run of [audition, full, band]) run(601)

  const tap = audition(3113),
    dry = full(3113),
    target = band(3113)
  for (const side of ['samples', 'right']) {
    assert.ok(difference(tap[side], target[side]) < 1e-6)
    assert.ok(difference(tap[side], dry[side]) > 0.01)
  }
  post({ type: 'listen', id: '' })
  audition(1025)
  full(1025)
  const back = audition(8000),
    untouched = full(8000)
  assert.deepEqual(back.samples, untouched.samples)
  assert.deepEqual(back.right, untouched.right)
})

test('the played pitch and warp set the visible harmonic range, including partial attenuation', () => {
  const p = library.get('swivel').open().patch
  const m = p.parts[0].sources[0]
  const measure = () => play(p)(3500).info().passband[m.id]
  const low = measure()
  m.pitch += 21
  const high = measure()
  near(high.hz / low.hz, 2 ** (21 / 12))
  assert.ok(high.full < high.upper && high.upper < low.upper)
  assert.ok(high.gain > 0 && high.gain < 1)
  m.warp = 90
  const bent = measure()
  near(bent.hz, high.hz)
  assert.ok(bent.upper < high.full)
})

test('a broad stroke previews only the selected wave before applying one change to every wave', () => {
  const row = spaced(Array.from({ length: 16 }, () => cycle('Saw', 2048)))
  const original = row.map((f) => f.samples)
  const edit = brush(row, 4, Infinity)
  edit.move(amplitude, 2, 7, -12)
  edit.apply(row, true)
  for (const [i, frame] of row.entries()) assert.equal(frame.samples === original[i], i !== 4)
  const last = row[4].samples
  edit.apply(row)
  for (const frame of row) assert.deepEqual(frame.samples, last)
})
