'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert, replace } = require('../../src/editor/model/compose.js')
const { validate } = require('../../src/editor/model/material.js')

function space() {
  const p = build('Space')
  addPart(p, 'osc', 'Tone', '', { shape: 0 }, { s: 100 })
  const room = insert(p, null, 'room', { mix: 100, size: 82 })
  return { p, room }
}

test('Bloom shifts the plotted peak continuously without moving pre-delay or decay', () => {
  const { room } = space()
  const plain = math.room(room)
  let previous = plain.rise
  assert.equal(previous, 0)
  for (let bloom = 1; bloom <= 100; ++bloom) {
    const space = math.room({ ...room, bloom })
    assert.deepEqual(space.arrivals, plain.arrivals)
    assert.equal(space.decay, plain.decay)
    assert.ok(space.rise > previous)
    previous = space.rise
  }
})

test('the tail colours the return while leaving the first reflections alone', () => {
  const { p, room } = space()
  const plain = play(p)()
  const pitch = insert(p, room, 'transpose', { mix: 75 })
  const shifted = play(p)()
  const early = 1000
  assert.ok(plain.samples.slice(0, early).some((x) => Math.abs(x) > 0.001))
  assert.deepEqual(shifted.samples.slice(0, early), plain.samples.slice(0, early))
  assert.ok(difference(shifted.samples, plain.samples) > 0.01)
  pitch.on = 0
  assert.deepEqual(play(p)().samples, plain.samples)
})

test('exchanging a room for a delay keeps the chain inside the loop', () => {
  const { p, room } = space()
  const shift = insert(p, room, 'shifter')
  for (const kind of ['echo', 'room']) {
    replace(p, room, kind)
    assert.equal(room.fx[0], shift)
    assert.equal(p.bus.length, 1)
    validate(p)
  }
})

test('monitor the return through a nested delay across uneven blocks', () => {
  const { p, room } = space()
  room.motion = 61
  room.bloom = 82
  const delay = insert(p, room, 'echo', { time: 3, feedback: 30 })
  insert(p, delay, 'filter')
  const tail = play(p, room, 'tail')().samples
  assert.ok(difference(tail, play(p, room, 'wet')().samples) > 0.01)
  assert.ok(tail.some((x) => Math.abs(x) > 0.01))
  const render = play(p, room, 'tail')
  const split = [971, 343, 1638, 15048].flatMap((n) => [...render(n).samples])
  assert.deepEqual(Float32Array.from(split), tail)
})
