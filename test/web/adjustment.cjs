const assert = require('node:assert/strict')
const test = require('node:test')
const { defs, contactPoint, routeDepth } = require('../../src/knf/patch/catalog.js')
const {
  adjustment,
  stopMotion,
  plotAxis,
  relativeMotion,
  keyMotion
} = require('../../src/editor/fabric/adjustment.js')
const { Parameter } = require('../../src/editor/fabric/parameter.js')
const { keyVelocity, padVelocity } = require('../../src/editor/model/velocity.js')

test('the keyboard plays from a ghost note to full velocity and Shift fixes the touch', () => {
  const positions = [0.02, 0.25, 0.5, 0.75, 0.98]
  assert.deepEqual(
    positions.map((x) => keyVelocity(false, x)),
    [1, 40, 88, 110, 127]
  )
  assert.equal(keyVelocity(false), 106)
  assert.ok(positions.every((x) => keyVelocity(true, x) === 48))
})

test('a pad keeps the chosen stroke across its full playing surface', () => {
  const hits = (altMax, alt) => [0, 0.5, 1].map((x) => padVelocity({ altMax }, alt, x))
  assert.deepEqual(hits(68, true), [1, 58, 68])
  assert.deepEqual(hits(68, false), [69, 110, 127])
  assert.deepEqual(hits(1, true), [1, 1, 1])
  assert.deepEqual(hits(126, false), [127, 127, 127])
  assert.deepEqual(hits(0, true), [1, 58, 127])
  assert.deepEqual(hits(127, false), [1, 110, 127])
})

test('a sweep catches named positions and fine travel picks up the exact blend', () => {
  const share = new Parameter({ ...defs.amp.velocityOut, initial: 63 })
  const blend = stopMotion(2, 80, share)
  assert.equal(blend(0.48, 0, false), 0.5)
  assert.equal(blend(0.52, 0, false), 0.5)
  assert.ok(blend(0.53, 0, false) > 0.5)
  const fine = stopMotion(2, 80, share)
  assert.equal(fine(0.1, 0.01, true), 0.65)
  assert.ok(Math.abs(fine(0.2, 0.1, false) - 0.85) < 1e-12)
  const slope = stopMotion(5, 138)
  assert.equal(slope(0.31, 0, false), 1)
  assert.equal(slope(0.69, 0, false), 3)
  assert.equal(slope(1, 0, false), 4)
})

test('a finger glides between keys or changes pressure on just the key it holds', () => {
  const first = keyMotion(40, 100, 0)
  const second = keyMotion(90, 100, 0.5)
  assert.equal(first(41, 99), undefined)
  assert.equal(second(73, 95).glide, true)
  assert.equal(first(42, 56).pressure, 0.5)
  assert.equal(first(80, 70).pressure, 26 / 80)
  assert.equal(second(91, 144).pressure, 0)
  assert.equal(first(39, 0).pressure, 1)
  assert.equal(first(39, 110).pressure, 0)
  assert.equal(second(96, 101).pressure, 0.5)
})

test('a bend belongs to one finger and leaves the pressure axis independent', () => {
  const note = keyMotion(30, 130, 0)
  const pad = keyMotion(70, 70, 0.5, true)
  assert.deepEqual(note(34, 86), { pressure: 0.5, bend: 0 })
  assert.deepEqual(note(41, 86), { pressure: 0.5, bend: 0 })
  assert.deepEqual(note(84, 86), { pressure: 0.5, bend: 0.5 })
  assert.deepEqual(pad(-15, 70), { pressure: 0.5, bend: -1 })
  assert.deepEqual(note(84, 130), { pressure: 0, bend: 0.5 })
  assert.deepEqual(note(30, 130), { pressure: 0, bend: 0 })
  assert.deepEqual(pad(70, 70), { pressure: 0.5, bend: 0 })
})

test('plot travel changes speed without rescaling the previous gesture', () => {
  const move = relativeMotion()
  assert.equal(move(40, 10, false).dx, 40)
  assert.equal(move(40, 10, true).dx, 40)
  assert.equal(move(50, 20, true).dy, 11)
  assert.equal(move(60, 20, false).dx, 51)
  assert.equal(move(60, 30, false, -40).dy, 12)
  assert.equal(move(60, 40, false, -25).dy, 13)
  assert.equal(move(60, 50, false, -12).dy, 23)
})

test('dragging a period follows the durations in the menu, including triplets', () => {
  const p = new Parameter(defs.hold.division)
  const move = adjustment(p)
  move(-10)
  assert.equal(p.value, p.order[p.order.indexOf(1) - 1])
  move(10)
  assert.equal(p.format(), '1/8')
  move(300)
  assert.equal(p.format(), '4/1')
})

test('a short plot can give a sweep more room without scaling its pickup', () => {
  const p = new Parameter(defs.string.stiffness)
  const move = plotAxis(p, 50, 100)
  move(2 / 50)
  assert.equal(p.value, 0)
  move(32 / 50)
  assert.equal(p.value, 30)
  move(42 / 50, true)
  assert.equal(p.value, 31)
})

test('a ratio drag walks intervals, ignores a wobble and can retrace a custom tuning', () => {
  const p = new Parameter(defs.osc.ratio)
  const move = adjustment(p)
  move(1)
  assert.equal(p.value, 1)
  move(9)
  assert.equal(p.value, 5 / 4)
  move(9)
  assert.equal(p.value, p.clamp(4 / 3))
  p.nudge(1)
  assert.equal(p.value, 3 / 2)
  p.set(1.4356, true)
  const back = adjustment(p)
  const positions = back(-10)
  assert.equal(p.value, p.clamp(4 / 3))
  assert.equal(p.neighbour(1, positions), 1.4356)
  assert.equal(p.neighbour(1), 3 / 2)
  back(10)
  assert.equal(p.value, 1.4356)
})

test('precision changes pick up the sounding value and share one undo boundary', () => {
  const edits = []
  const p = new Parameter({ ...defs.amp.pitch, change: (p, old) => edits.push([old, p.value]) })
  p.begin()
  const move = adjustment(p)
  move(13)
  assert.equal(p.value, 4)
  move(0, true)
  assert.equal(p.value, 4)
  move(2, true)
  const exact = p.value
  assert.ok(exact > 4 && exact < 4.2)
  move(0, false)
  move(3)
  assert.equal(p.value, 5)
  move(-3)
  assert.equal(p.value, exact)
  p.end()
  assert.deepEqual(edits, [[0, exact]])
  p.begin()
  adjustment(p)(-16)
  p.end(true)
  assert.equal(p.value, exact)
  assert.equal(edits.length, 1)
})

test('a grabbed fader reaches both rail ends across a detent and lets go in Fine', () => {
  const p = new Parameter({ ...defs.combine.mix, initial: 86 })
  const move = adjustment(p, 200, 171)
  move(-71)
  assert.equal(p.value, 50)
  move(-100)
  assert.equal(p.value, 0)
  move(200)
  assert.equal(p.value, 100)
  move(-20, true)
  assert.equal(p.value, 99)
  move(-4, false)
  assert.ok(p.value < 98 && p.value > 96)
})

test('soft marks catch a sweep and leave precise edits alone', () => {
  const p = new Parameter({ ...defs.osc.pan, initial: -50 })
  const move = adjustment(p, 200)
  move(49)
  assert.equal(p.value, 0)
  move(5)
  assert.ok(p.value > 0 && p.value < 1.1)
  p.set(-0.2)
  p.nudge(1)
  assert.equal(p.value, 0)
  p.set(-0.2)
  const fine = adjustment(p, 200)
  fine(1, true)
  assert.ok(p.value < 0 && p.value > -0.2)
  fine(-1, true)
  assert.equal(p.value, -0.2)
})

test('integer tuning tolerates a wobble and Fine reaches individual seeds', () => {
  const pitch = new Parameter(defs.osc.pitch)
  const move = adjustment(pitch)
  move(1)
  assert.equal(pitch.value, 0)
  move(2)
  assert.equal(pitch.value, 1)
  const seed = new Parameter(contactPoint.seed)
  adjustment(seed)(3, true)
  assert.equal(seed.value, seed.initial + 1)
})

test('short times and shallow depths have room for small movements without losing range', () => {
  for (const [field, start, limit] of [
    [contactPoint.at, 0, 0.1],
    [defs.wire.depth, 1.28, 1.4],
    [routeDepth(defs.osc.ratio), 0.01, 0.012],
    [routeDepth(defs.wire.depth), 0.5, 0.7],
    [defs.event.hold, 0.8, 0.85]
  ]) {
    const p = new Parameter({ ...field, initial: start })
    const move = adjustment(p)
    move(1)
    assert.ok(p.value > start && p.value < limit, field.name + ' ' + p.value)
    move(200)
    assert.equal(p.value, p.max)
    move(-200)
    assert.equal(p.value, p.min)
  }
})
