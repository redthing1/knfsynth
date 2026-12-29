'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { partials, build } = require('../../src/editor/model/create.js')
const { addMod, addPart, route, insert } = require('../../src/editor/model/compose.js')
const { bank } = require('../../src/editor/model/bank.js')
const { groups } = require('../../src/editor/model/groups.js')
const { validate } = require('../../src/editor/model/material.js')
const { synth, error } = require('./support/partials.cjs')
const { play, difference } = require('./support/stereo.cjs')

function experiment(n = 32, over = {}) {
  const p = build('Window')
  p.main.level = -24
  const x = partials(n)
  x.group.fill(1)
  const b = addPart(
    p,
    'bank',
    'Body',
    '',
    { partials: x, window: 1, centre: 7, radius: 4, ...over },
    { a: 0.1, d: 1, s: 100, r: 12 }
  )
  return { p, b, m: b.sources[0], x }
}
const rms = (w) => Math.sqrt(w.reduce((s, x) => s + x * x, 0) / w.length)
const db = (a, b) => 20 * Math.log10(a / b)

test('Listening to one partial includes both sides of a group edge', () => {
  const { p, m, x } = experiment(12, { centre: 6, radius: 4, tune: -5, gain: 2 })
  const index = 3
  const isolated = play(p, m, 'partial', index)(4096).samples
  const levels = x.points[0].levels
  const level = levels[index]
  levels.fill(0)
  levels[index] = level
  const single = play(p, m)(4096).samples
  assert.ok(rms(single) > 0)
  assert.ok(error(single, isolated) < 1e-6)
})

test('Fixed bands follow actual frequency. Key tracking follows the same harmonic', () => {
  const { m, x } = experiment(16, { centre: 8, radius: 1, tracking: 0, gain: -48 })
  const peak = (key) => Array.from(math.partials(m, key).weights).findIndex((v) => v > 0.999) + 1
  assert.equal(peak(60), 8)
  assert.equal(peak(72), 4)
  assert.equal(peak(48), 16)
  m.pitch = 12
  assert.equal(peak(60), 4)
  m.tracking = 100
  assert.equal(peak(60), 8)
  assert.equal(peak(72), 8)
  assert.equal(peak(48), 8)
  m.pitch = 0
  x.points[0].levels.fill(0)
  x.points[0].levels[3] = 0.35
  const level = (key) => rms(synth(m, math.hz(key), 6000))
  const a = level(72),
    b = level(60)
  m.tracking = 0
  assert.ok(Math.abs(db(level(72), a) + 48) < 0.01)
  assert.equal(b, level(60))
  x.group[3] = 0
  assert.equal(a, level(72))
})

test('A neutral band can sweep through the bank and rejoin without changing the audio', () => {
  const { p, b, m, x } = experiment(48, { window: 0 })
  x.rings = x.offsets.map((_, i) => 200 + 8 * i)
  const original = play(p)(24000).samples
  m.window = 1
  const movement = addMod(p, 'lfo', 'Play', { rate: 5.1 })
  route(p, movement, m, 'centre', 23)
  groups.addBand(p, b, m)
  const changed = play(p)(24000).samples
  assert.ok(difference(original, changed) < 1e-7)
})

test('A band extracted to another source retains the dry half of each edge', () => {
  const { p, b, m, x } = experiment(24, { centre: 12, radius: 8, life: 1.8, tune: 5 })
  x.rings = x.offsets.map((_, i) => (i % 2 ? 80 : 370))
  bank.mask(x, 'Odd')
  const direct = groups.addSources(p, b, [m], 'Chest')
  const band = groups.addBand(p, b, m, 'Edges')
  insert(p, band, 'drive', { drive: 9 })
  const before = play(p)(12000).samples
  const n = bank.extract(p, b, m)
  assert.equal(m.bandOutput, undefined)
  assert.equal(n.bandOutput, band.id)
  assert.equal(n.output, direct.id)
  const after = play(p)(12000).samples
  assert.ok(error(before, after) < 1e-6)
})

test('Ring times are T60 in milliseconds and only group members follow Length', () => {
  const { p, m, x } = experiment(1, { centre: 1 })
  x.rings = [100]
  const start = 240
  for (const life of [1, 2, 4]) {
    m.life = life
    const ys = synth(m, 1000, 20000)
    const portion = (t) => rms(ys.slice(start + t, start + t + 480))
    assert.ok(Math.abs(db(portion(4800 * life), portion(0)) + 60) < 0.02)
    assert.ok(error(ys, synth(m, 1000, 20000, 37)) < 1e-7)
  }
  x.group[0] = 0
  const plain = synth(m, 1000, 6000)
  m.life = 1
  assert.deepEqual(plain, synth(m, 1000, 6000))
  bank.resize(x, 4)
  assert.deepEqual(x.rings, [100, 0, 0, 0])
  validate(p)
  for (const invalid of [
    [0.5, 0, 0, 0],
    [1, 50],
    [-20, 0, 0, 0],
    [0, 0, 0, 16001]
  ]) {
    x.rings = invalid
    assert.throws(() => validate(p))
  }
})

test('Changing Length advances both ring clocks from the energy already lost', () => {
  const { p, m, x } = experiment(3, { life: 2 })
  x.rings = [350, 410, 1600]
  const advance = play(p)
  const first = advance(4800)
  const before = first.info().decay[m.id]
  assert.ok(Math.abs(before.age - 100) < 1e-7)
  assert.ok(Math.abs(before.selected - 50) < 1e-7)
  first.post({ type: 'panel', changes: [{ id: m.id, key: 'life', value: 0.5 }] })
  const after = advance(4800).info().decay[m.id]
  assert.ok(Math.abs(after.age - 200) < 1e-7)
  assert.ok(Math.abs(after.selected - 250) < 1e-7)
  assert.ok(Math.abs(math.retention(350, 350) - 0.001) < 1e-12)
  assert.equal(math.retention(350, 0), 1)
})

test('Stagger spreads the selected times independently of the moving band', () => {
  const { m, x } = experiment(7, { clock: 3, seek: 50, stagger: 100, centre: 4, radius: 4 })
  x.group = [0, 1, 0, 1, 1, 0, 1]
  const times = (t) => math.partials(m, 60, t).times
  assert.ok(times(0.5).every((t) => t === 0.5))
  bank.insert(x.points, 0)
  x.points[0].levels.fill(0)
  x.points[1].levels.fill(1)
  const group = times(0.5)
  assert.deepEqual([...group], [0.5, 0.75, 0.5, 0.55, 0.45, 0.5, 0.25])
  for (const t of [0, 1]) assert.ok(times(t).every((v) => v === t))

  // the split member still contributes its unshifted half at the plain time.
  const { weights } = math.partials(m)
  const single = new Float64Array(2)
  const full = math.spectrum(x.points, group, new Float64Array(14))
  const actual = synth(m, 220, 2048)
  for (const i of group.keys()) {
    math.spectrum(x.points, group, single, i)
    assert.deepEqual(single, full.slice(i * 2, i * 2 + 2))
    assert.deepEqual(single, math.spectrum(x.points, group[i], new Float64Array(2), i))
  }
  x.points[0].levels = Array.from(weights, (w, i) => 0.5 * (1 - w) + group[i] * w)
  x.points.pop()
  assert.ok(error(actual, synth(m, 220, 2048)) < 1e-6)
  bank.insert(x.points, 0)
  bank.mask(x, 'One', 3)
  assert.equal(times(0.5)[3], 0.25)
  m.stagger = -100
  assert.equal(times(0.5)[3], 0.75)
})

test('Stagger preserves loop and bounce across host cuts and phase wraps', () => {
  const { p, m, x } = experiment(12, { time: 11, stagger: 91, tune: -4 })
  bank.insert(x.points, 0)
  x.points[0].phases.fill(0.49)
  x.points[1].phases.fill(-0.49)
  bank.insert(x.points, 0, 0.371)
  x.points[1].levels.fill(0.3)
  for (const clock of [1, 2]) {
    m.clock = clock
    assert.ok(error(synth(m, 220, 4096), synth(m, 220, 4096, 7)) < 1e-6)
  }
  m.stagger = 0
  const still = play(p)(4096).samples
  route(p, addMod(p, 'lfo', 'Spread', { rate: 8 }), m, 'stagger', 90)
  assert.ok(error(still, play(p)(4096).samples) > 0.01)
})
