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
  envelopeShape,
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
  corner(19, 1, false, adjust)
  assert.deepEqual(moves, [['d', 0.125]])
  corner(19, 26, false, adjust)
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
  tail(34, 0, false, adjust)
  tail(34, 0, true, adjust)
  tail(68, 0, true, adjust)
  assert.deepEqual(moves.slice(-2), [
    ['r', 0.25],
    ['r', 0.275]
  ])
})
