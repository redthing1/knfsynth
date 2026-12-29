'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play, difference } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart } = require('../../src/editor/model/compose.js')

function source(options) {
  const p = build('Cut')
  const b = addPart(
    p,
    'take',
    'Tap',
    '',
    { asset: { id: 'deep' }, root: 48, clock: 3, ...options },
    { a: 0.1, s: 100 }
  )
  return { p, m: b.sources[0] }
}

test('aligned grains reconstruct a loop in both directions, including the join', () => {
  for (const reverse of [false, true]) {
    const { p, m } = source({
      start: reverse ? 82 : 10,
      end: reverse ? 10 : 82,
      seek: 0,
      size: 80,
      density: 4,
      speed: 1,
      spray: 0
    })
    const grains = play(p)()
    assert.equal(grains.info().grains[m.id].length, 8)
    m.clock = 1
    const loop = play(p)()
    assert.ok(difference(grains.samples, loop.samples) < 1e-6)
    assert.equal(loop.info().grains[m.id], undefined)
  }
})

test('the grain scan is independent of note pitch and can stop inside a reversed cut', () => {
  const { p, m } = source({ start: 90, end: 10, speed: 0, seek: 75, spray: 5, spread: 70 })
  const a = play(p)()
  assert.ok(Math.abs(a.info().cursor[m.id] - 0.3) < 1e-6)
  assert.ok(difference(a.samples, a.right) > 0.001)
  assert.deepEqual(play(p)().samples, a.samples)
  m.pitch = 12
  const b = play(p)()
  assert.equal(b.info().cursor[m.id], a.info().cursor[m.id])
  assert.ok(difference(a.samples, b.samples) > 0.001)
  m.speed = -0.1
  const c = play(p)()
  assert.ok(c.info().cursor[m.id] > a.info().cursor[m.id])
  for (const [i, x] of c.info().grains[m.id].entries()) {
    if (i % 2) assert.ok(x >= 0 && x < 1)
    else assert.ok(x >= 0.1 && x <= 0.9)
  }
})
