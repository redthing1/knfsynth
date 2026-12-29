'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const { chain } = require('../../src/editor/model/chain.js')
const { addPart, insert, route, replace } = require('../../src/editor/model/compose.js')
const { copyInsert, pasteInsert } = require('../../src/editor/model/transfer.js')
const { validate } = require('../../src/editor/model/material.js')
const { incoming, copy } = require('../../src/editor/model/patch.js')

function sound(time) {
  const p = build('Clock')
  addPart(p, 'osc', 'Bell', '', { shape: 0 }, { s: 100 })
  const delay = insert(p, null, 'echo', { time, spread: 0, feedback: 70, mix: 100 })
  return { p, delay }
}

test('the stereo ruler follows both paths through cross-feedback', () => {
  const { delay } = sound(200)
  delay.spread = 50
  delay.feedback = 80
  function arrivals(width) {
    const [, , , taps] = math.echo({ ...delay, width })
    const map = new Map()
    for (let i = 0; i < taps.length; i += 3)
      map.set(Math.round(taps[i] * 1000), [taps[i + 1], taps[i + 2]])
    return map
  }
  const separate = arrivals(0)
  assert.deepEqual(separate.get(400), [0.76, 0])
  assert.deepEqual(separate.get(520), [0, 0.76])
  const bounce = arrivals(100)
  assert.deepEqual(bounce.get(460), [0.76, 0.76])
  assert.equal(bounce.has(400), false)
  assert.deepEqual(arrivals(50).get(460), [0.38, 0.38])
})

test('repeat processors change the second echo and leave the first alone', () => {
  const { p, delay } = sound(10)
  const plain = play(p)(3200)
  const shift = insert(p, delay, 'shifter', { shift: 100, spread: 0, mix: 100 })
  const inside = play(p)(3200)
  assert.deepEqual(inside.samples.subarray(0, 960), plain.samples.subarray(0, 960))
  assert.ok(difference(inside.samples, plain.samples) > 0.02)
  const feed = play(p, delay, 'repeats')(3200)
  const solo = play(p, shift)(3200)
  assert.ok(feed.samples.slice(480, 960).some((x) => Math.abs(x) > 0.01))
  assert.ok(difference(feed.samples, solo.samples) > 0.01)
  chain.move(p, shift, p.bus, 0)
  assert.ok(difference(play(p)(960).samples, plain.samples) > 0.02)
})

test('sub-block feedback, sidechain and monitor positions survive arbitrary host boundaries', () => {
  const { p, delay } = sound(0.3)
  const second = insert(p, delay, 'echo', { time: 0.7, spread: 32 })
  const comp = insert(p, second, 'compressor', { listen: p.parts[0].id, threshold: -36 })
  insert(p, second, 'drive', { drive: 20 })
  for (const [probe, band] of [[undefined], [delay, 'wet'], [comp, 'detector'], [second, 'repeats']]) {
    const whole = play(p, probe, band)(4096).samples
    const render = play(p, probe, band)
    const split = [1, 23, 47, 56, 296, 3673].flatMap((n) => [...render(n).samples])
    assert.deepEqual(Float32Array.from(split), whole)
    assert.ok(whole.some((x) => Math.abs(x) > 0.001))
  }
})

test('move, split, borrow and replace preserve the identity of the repeat path', () => {
  const { p, delay } = sound(200)
  const filter = insert(p, null, 'filter')
  const shift = insert(p, delay, 'shifter')
  route(p, 'wheel', shift, 'shift', 28)
  const path = chain.movePaths(p, filter).find((item) => item.owner === delay)
  chain.move(p, filter, path.owner.fx, 0)
  const stage = chain.split(p, filter)
  assert.deepEqual(delay.fx, [stage, shift])
  assert.throws(() => chain.move(p, delay, stage.lanes[0].fx), /itself/)
  const other = sound(400)
  const sub = pasteInsert(other.p, copyInsert(p, delay), other.delay)
  assert.equal(incoming(other.p, sub.fx[1].id)[0].key, 'shift')
  validate(other.p)
  replace(p, delay, 'chorus')
  assert.deepEqual(p.bus, [delay, stage, shift])
  replace(p, delay, 'echo')
  assert.deepEqual(delay.fx, [])
  assert.equal(incoming(p, shift.id).length, 1)
  validate(p)
  const bad = copy(p)
  bad.bus[2].fx = []
  assert.throws(() => validate(bad))
})
