const test = require('node:test')
const assert = require('node:assert/strict')
const { Parameter } = require('../../src/editor/fabric/parameter.js')

test('negative and positive blend stops accept their compact and full labels', () => {
  const { defs } = require('../../src/knf/patch/catalog.js')
  for (const data of [defs.transistor.poles, defs.osc.shape]) {
    const p = new Parameter(data)
    for (const amount of [0, 0.125, 0.25, 0.5625, 0.875, 1]) {
      const v = p.at(amount)
      assert.equal(p.parse(p.format(v)), v)
      assert.equal(p.parse(p.compact(v)), v)
    }
  }
  const output = new Parameter(defs.transistor.poles)
  assert.equal(output.format(2.5), '24 dB → Dip 50%')
  assert.equal(output.parse('12'), 0)
  assert.equal(output.parse('dip 50%'), 2.5)
  for (const bad of ['Band 2%', '18 dB → Dip 10%', 'Dip 120%']) {
    assert.ok(Number.isNaN(output.parse(bad)))
  }
})

test('small fields abbreviate long times and frequencies without rounding the edit', () => {
  const initial = 1783.1
  for (const [unit, label] of [
    ['Hz', '1.78 kHz'],
    ['ms', '1.78 s']
  ]) {
    const p = new Parameter({ name: 'Value', unit, initial, min: -20000, max: 20000 })
    assert.equal(p.compact(), label)
    assert.equal(p.parse(label), 1780)
    assert.equal(p.parse(p.format()), initial)
    p.set(-12300)
    assert.equal(p.parse(p.compact()), -12300)
  }
})

test('a large tuning offset fits on one line and keeps the cents on entry', () => {
  const p = new Parameter({
    name: 'Tune',
    unit: 'ct',
    digits: 2,
    initial: -438.95,
    min: -1200,
    max: 1200
  })
  assert.equal(p.compact(), '-439 ct')
  assert.equal(p.parse(p.format()), -438.95)
  assert.equal(p.compact(-12.5), '-12.5 ct')
})

test('linear, bipolar and logarithmic controls round-trip native values', () => {
  for (const config of [
    { min: 0, max: 1 },
    { min: -24, max: 24 },
    { min: -100, max: 100, fineEnds: true },
    { min: -2000, max: 2000, centerScale: 0.5 },
    { min: -72, max: 72, centerScale: 0.25 },
    { min: 0, max: 100, centerScale: 4 },
    { min: 20, max: 20000, log: true }
  ]) {
    const p = new Parameter({ name: 'Frequency', ...config })
    for (let i = 0; i <= 100; ++i) {
      const unit = i / 100
      assert.ok(Math.abs(p.fraction(p.at(unit)) - unit) < 1e-10)
    }
    assert.equal(p.fraction(-10e5), 0)
    assert.equal(p.fraction(10e5), 1)
  }
})

test('small signed depths stay readable and editable on a full-range dial', () => {
  const depth = new Parameter({
    name: 'Depth',
    min: -2000,
    max: 2000,
    centerScale: 0.5,
    digits: 1,
    unit: 'ms'
  })
  assert.equal(depth.at(0.5), 0)
  assert.equal(depth.fraction(0), 0.5)
  assert.equal(depth.at(1), 2000)
  assert.equal(depth.at(0), -2000)
  assert.equal(depth.format(-0.19), '-0.19 ms')
  const n = depth.at(0.5 + 0.1 / 128)
  assert.ok(n > 0 && n < 0.01)
  assert.notEqual(depth.format(n), depth.format(0))
  depth.set(-0.19)
  depth.nudge(-1, true)
  assert.ok(depth.value > -0.21 && depth.value < -0.19)
  assert.equal(depth.format(184.23), '184.2 ms')
  const strike = new Parameter({
    name: 'Decay',
    min: 0.1,
    max: 6000,
    log: true,
    digits: 1,
    unit: 'ms'
  })
  assert.equal(strike.format(0.42), '0.42 ms')
})

test('gate lengths accept both step labels with the decimal keyboard', () => {
  const { defs } = require('../../src/knf/patch/catalog.js')
  const gate = new Parameter(defs.event.hold)
  assert.equal(gate.inputMode, 'decimal')
  assert.equal(gate.format(1), '1 step')
  assert.equal(gate.format(1.25), '1.25 steps')
  assert.equal(gate.parse('1 step'), 1)
  assert.equal(gate.parse('1,25 steps'), 1.25)
})

test('a whole drag is one change, while observers see each value', () => {
  const events = [],
    seen = [],
    mirror = []
  const p = new Parameter({ name: 'Depth', change: (p, old) => events.push([old, p.value]) })
  const detach = p.watch((p) => seen.push(p.value))
  p.watch((p) => mirror.push(p.value))
  assert.ok(p.begin())
  assert.ok(!p.begin())
  p.set(0.1)
  p.set(0.1)
  p.value = 0.4
  p.end()
  assert.deepEqual(events, [[0, 0.4]])
  assert.deepEqual(seen, [0, 0.1, 0.4])
  assert.deepEqual(mirror, seen)
  detach()
  p.begin()
  p.set(0.6)
  p.end(true)
  assert.equal(p.value, 0.4)
  assert.deepEqual(events, [[0, 0.4]])
  assert.deepEqual(seen, [0, 0.1, 0.4])
  assert.deepEqual(mirror, [0, 0.1, 0.4, 0.6, 0.4])
})

test('a stepped parameter snaps from its minimum and resets to its home', () => {
  const p = new Parameter({
    name: 'Gain',
    min: -12,
    max: 12,
    step: 0.1,
    initial: -3,
    home: 0,
    unit: 'dB'
  })
  p.value = 1.369
  assert.equal(p.value, 1.4)
  assert.equal(p.format(), '1.4 dB')
  assert.equal(p.parse('−1,6 dB'), -1.6)
  assert.ok(Number.isNaN(p.parse('')))
  p.value = 50
  assert.equal(p.value, 12)
  p.reset()
  assert.equal(p.value, 0)
  assert.equal(p.initial, -3)
})

test('enum controls share order, display names and wraparound', () => {
  const p = new Parameter({
    name: 'Shape',
    options: ['Sine', { name: 'Saw', icon: 'saw' }, 'Pulse']
  })
  p.nudge(-1)
  assert.equal(p.format(), 'Pulse')
  p.nudge(1)
  assert.equal(p.value, 0)
  p.value = p.parse('Saw')
  assert.equal(p.format(), 'Saw')
})

test('custom formatting receives the real value and parsing returns native units', () => {
  const p = new Parameter({
    name: 'Time',
    min: 0,
    max: 2000,
    initial: 125,
    format: (ms) => ms / 1000 + 's',
    parse: (text) => Number.parseFloat(text) * 1000
  })
  assert.equal(p.format(), '0.125s')
  assert.equal(p.parse(p.format()), 125)
})

test('invalid ranges and non-finite edits cannot corrupt the value', () => {
  for (const opts of [
    { log: true },
    { min: 2, max: 2 },
    { step: -1 },
    { min: -1, centerScale: 0 },
    { min: -2, centerScale: 1 },
    { options: [] },
    { digits: -2 }
  ]) {
    assert.throws(() => new Parameter({ name: 'Invalid', ...opts }), RangeError)
  }
  const p = new Parameter({ name: 'Level', initial: 0.5 })
  for (const n of [Infinity, NaN, '12']) assert.throws(() => p.set(n), RangeError)
  assert.equal(p.value, 0.5)
})

test('binding a view paints once and sends no initial edit', () => {
  const p = new Parameter({ name: 'Pressure', initial: 0.2 })
  const changes = [],
    paints = []
  p.onValue((control) => changes.push(control.value))
  p.watch((control) => paints.push(control.value))
  assert.deepEqual(paints, [0.2])
  assert.deepEqual(changes, [])
  p.set(0.7)
  assert.deepEqual(paints, [0.2, 0.7])
  assert.deepEqual(changes, [0.7])
})

test('A pitched drawing steps by semitones without losing an off-grid frequency', () => {
  require('./setup.cjs')
  const { contactPoint } = require('../../src/knf/patch/catalog.js')
  const { noteField } = require('../../src/editor/model/notes.js')
  const p = new Parameter({ ...noteField(contactPoint.hz), initial: 442 })
  assert.equal(p.compact(), 'A4 +8')
  assert.equal(p.secondary(), '442 Hz')
  const steps = p.positions()
  const i = steps.indexOf(442)
  assert.equal(steps[i - 1], 440)
  assert.equal(p.format(steps[i + 1]), 'A#4')
  p.set(p.parse('Bb4'))
  p.nudge(-1)
  assert.equal(p.value, 440)
  assert.equal(p.parse('442 Hz'), 442)
})

test('pitched controls accept notes, accidentals and offsets while keeping Hz as their value', () => {
  const { math } = require('./setup.cjs')
  const { Session } = require('../../src/editor/model/session.js')
  const { build } = require('../../src/editor/model/create.js')
  const { insert, addPart } = require('../../src/editor/model/compose.js')
  const p = build('Bars')
  const a = addPart(p, 'formant', 'Blow')
  const shell = insert(p, a, 'body')
  const s = new Session(p)
  const pitch = s.param(shell, 'tune')
  for (const [label, key] of [
    ['C4', 60],
    ['eb3', 51],
    ['D#3', 51],
    ['F♯2 − 13ct', 41.87],
    ['b♭5+8.5c', 82.085],
    ['A4', 69]
  ]) {
    assert.ok(Math.abs(pitch.parse(label) - math.hz(key)) < 1e-8, label)
  }
  for (const raw of ['A', 'Ab.1', 'E###7', 'B2 Hz', 'C4+1st', 'D3.5', 'A4 xyz'])
    assert.ok(Number.isNaN(pitch.parse(raw)), raw)
  assert.equal(pitch.parse('440 Hz'), 440)
  assert.equal(pitch.parse('440'), 440)
  assert.equal(pitch.secondary(math.hz(60)), 'C4')
  assert.equal(pitch.secondary(math.hz(63.27)), 'D#4 +27 ct')
  assert.ok(Number.isNaN(s.param(shell, 'coupling').parse('C4')))
  assert.ok(Number.isNaN(s.param(a.sources[0], 'bandwidth').parse('C4')))
  assert.ok(Math.abs(s.param(a.sources[0], 'centre').parse('C5') - 2) < 1e-12)
})
