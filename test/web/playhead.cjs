'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { Playhead, envelopePosition } = require('../../src/editor/model/playhead.js')

test('The envelope leaves the held curve at the played level, including early key-up', () => {
  const times = { a: 750, d: 290, r: 510 }
  const shape = { a: 0.22, d: 0.28, r: 0.19 }
  const point = (age, gate = null) => envelopePosition(age, gate, times, shape)
  assert.equal(point(-1), null)
  for (const gate of [0, 130, 750, 860, 1040, 2000, 12000]) {
    const from = point(gate).x
    assert.equal(point(gate, gate).x, from)
    assert.equal(point(gate + 49, gate).gate, from)
    assert.equal(point(gate + 255, gate).x, from + 0.095)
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
