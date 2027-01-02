'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {
  Playhead,
  envelopePosition,
  releasePosition
} = require('../../src/editor/model/playhead.js')

const {
  stageAt,
  top,
  bottom,
  envelopeGrips,
  envelopeShape,
  envelopeTrace,
  envelopeDrag
} = require('../../src/editor/model/envelope_shape.js')

test('The envelope leaves the held curve at the played level, including early key-up', () => {
  const times = { a: 750, d: 290, r: 510 }
  const shape = { a: 0.22, d: 0.28, r: 0.19 }
  const point = (age, gate = null) => envelopePosition(age, gate, times, shape)
  assert.equal(point(-1), null)
  for (const gate of [0, 130, 750, 860, 1040, 2000, 12000]) {
    const from = point(gate).x
    assert.equal(point(gate, gate).x, from)
    assert.equal(point(gate + 49, gate).gate, from)
    const half = point(gate + 255, gate)
    const end = releasePosition(shape) + shape.r
    assert.equal(half.sample, from + 0.095)
    assert.ok(Math.abs(half.x - (end + from) / 2) < 1e-12)
    assert.ok(Math.abs(point(gate + 509.9999, gate).x - end) < 1e-6)
    if (gate >= times.a + times.d + 180) assert.ok(Math.abs(half.sample - half.x) < 1e-12)
    assert.equal(point(gate + 510, gate), null)
  }
})

test('the played outline and its head meet through an interrupted attack, decay or sustain', () => {
  const { math } = require('./setup.cjs')
  const times = {
    a: 120,
    d: 300,
    s: 37,
    r: 240,
    attackBend: 20,
    ease: 50,
    curve: -28,
    releaseBend: -60
  }
  const shape = envelopeShape(
    (k) => (k === 's' ? times.s / 100 : 0.6),
    (k) => times[k]
  )
  for (const gate of [24, 120, 230, 480, 900]) {
    const from = envelopePosition(gate, null, times, shape).x
    const outline = []
    envelopeTrace(shape, (x, level) => outline.push({ x, level }), from)
    const tail = outline.slice(-50, -1)
    assert.equal(tail[0].x, from)
    math.traceEnvelope(times, (sample) => {
      for (const [i, { x, level }] of tail.entries()) {
        const age = gate + (times.r * i) / (tail.length - 1)
        assert.ok(Math.abs(level - sample(age, gate)) < 1e-6)
        if (i < tail.length - 1)
          assert.ok(Math.abs(x - envelopePosition(age, gate, times, shape).x) < 1e-6)
      }
    })
  }
})

test('The display moves between packets and stops if the audio clock stalls', () => {
  const clock = new Playhead()
  clock.hear(1, 20, true)
  assert.equal(clock.elapsed(36), 16)
  clock.hear(1.034, 51, true)
  const plotted = 1034 + clock.elapsed(51)
  assert.ok(plotted > 1031 && plotted < 1034)
  assert.equal(clock.elapsed(400), 50)
  clock.hear(1.034, 402, true)
  assert.equal(clock.elapsed(451), 0)
  clock.hear(0, 461, true)
  assert.equal(clock.elapsed(462), 1)
  clock.hear(0.03, 485, false)
  assert.equal(clock.elapsed(510), 0)
})

test('an early packet preserves the remaining travel between redraws', () => {
  const clock = new Playhead()
  const at = (t) => clock.last + clock.sampled(t)
  clock.hear(0.01, 0, true)
  at(16)
  clock.hear(0.044, 32, true)
  assert.equal(at(32), 26)
  clock.hear(0.076, 48, true)
  assert.equal(at(48), 42)
  assert.equal(at(64), 58)
  assert.equal(at(80), 74)
  assert.equal(at(96), 76)
  clock.hear(0, 100, true)
  assert.equal(at(100), 0)
})

test('a short attack never forecasts a peak past a key-up between packets', () => {
  const clock = new Playhead()
  const times = { a: 70, d: 1300, r: 1630 }
  const shape = { a: 0.17, d: 0.32, r: 0.24 }
  const at = (now, gate = null) =>
    envelopePosition(clock.last + clock.sampled(now), gate, times, shape).x

  clock.hear(0.012, 0, true)
  const first = at(0)
  // the key lifts at 32 ms. the next meter packet has yet to arrive.
  assert.equal(at(33), first)
  clock.hear(0.047, 50, true)
  const next = at(50, 32)
  assert.ok(next > first && next < shape.a * (32 / 70))
  assert.ok(at(66, 32) > next)

  const prior = at(100, 32)
  clock.hear(0.082, 155, true)
  assert.ok(at(155, 32) > prior)
  clock.hear(0, 170, true)
  assert.equal(at(170), 0)
})

test('flat stages stay bendable on a narrow graph with sub-millisecond times', () => {
  const w = 144,
    h = 77
  const shape = envelopeShape(
    () => 0,
    () => 0
  )
  const gate = releasePosition(shape)
  const hit = (x, y) => stageAt(shape, { x, y, w, h })
  assert.equal(hit(gate - 1 / w, bottom), 's')
  assert.equal(hit(gate + shape.r / 2, bottom), 'releaseBend')
  assert.equal(hit(gate + shape.r - 2 / w, bottom), 'r')

  shape.s = top
  assert.equal(hit(shape.a, top), 'a')
  assert.equal(hit(shape.a + shape.d / 2, top), 'curve')
  assert.equal(hit(shape.a + shape.d, top), 'd')
})

test('grips follow the pointer on a wide plot and stay distinct on a short sustain', () => {
  const wide = 660,
    h = 120
  const edit = { a: 0.4, d: 0.5, s: 0.6, r: 0.3 }
  const shape = () =>
    envelopeShape(
      (key) => edit[key],
      () => 0
    )
  for (const key of ['a', 'd', 's', 'r']) {
    const from = envelopeGrips(shape())[key]
    const update = envelopeDrag(key, wide, h)
    const across = key === 's' ? 0 : 14
    const down = key === 's' ? 12 : 0
    update(across + (key === 'd' ? 2 : 0), down, false, (field, n) => (edit[field] += n))
    const to = envelopeGrips(shape())[key]
    assert.ok(Math.abs((to[0] - from[0]) * wide - across) < 1e-6)
    assert.ok(Math.abs((to[1] - from[1]) * h - down) < 1e-6)
  }
  const narrow = envelopeShape(
    () => 1,
    () => 0
  )
  for (const [key, [x, y]] of Object.entries(envelopeGrips(narrow))) {
    assert.equal(stageAt(narrow, { x, y, w: 164, h: 68 }), key)
  }
})

test('compact envelope edits have fine travel and decay and sustain can move together or alone', () => {
  const diagram = envelopeShape(
    () => 0.5,
    (key) => (key === 'curve' ? -35 : 0)
  )
  const w = 188,
    h = 92
  const pick = (x, y) => stageAt(diagram, { x, y, w, h })
  assert.equal(pick(diagram.a, top), 'a')
  assert.equal(pick(diagram.a + diagram.d, diagram.s), 'd')
  assert.equal(pick(0.56, diagram.s), 's')
  assert.equal(pick(releasePosition(diagram) + diagram.r, bottom), 'r')
  assert.equal(pick(0.25, 0.26), 'curve')
  assert.equal(pick(diagram.a / 2, 0.5), 'attackBend')
  assert.equal(pick(releasePosition(diagram) + diagram.r / 2, 0.75), 'releaseBend')
  const moves = []
  const adjust = (key, n) => moves.push([key, n])
  const corner = envelopeDrag('d', w, h)
  corner(0, 0, false, adjust)
  corner(11.5, 1, false, adjust)
  assert.deepEqual(moves, [['d', 0.125]])
  corner(11.5, 2 + (h * (bottom - top)) / 4, false, adjust)
  assert.deepEqual(moves.at(-1), ['s', -0.25])
  corner(2, 2, false, adjust)
  assert.deepEqual(moves.slice(-2), [
    ['d', 0],
    ['s', 0]
  ])

  const rise = envelopeDrag('attackBend', w, h)
  rise(1, 0, false, adjust)
  rise(1, -24, false, adjust)
  rise(80, -24, false, adjust)
  assert.deepEqual(moves.at(-1), ['attackBend', 0.25])

  const stretch = envelopeDrag('releaseBend', w, h)
  stretch(-17, 2, false, adjust)
  stretch(-17, 42, false, adjust)
  assert.deepEqual(moves.at(-1), ['r', -0.125])

  const tail = envelopeDrag('r', w, h)
  tail(19, 0, false, adjust)
  tail(19, 0, true, adjust)
  tail(38, 0, true, adjust)
  assert.deepEqual(moves.slice(-2), [
    ['r', 0.25],
    ['r', 0.275]
  ])
})
