'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play, difference } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, route } = require('../../src/editor/model/compose.js')
const { media } = require('../../src/editor/model/material.js')
const { grainRead } = require('../../src/knf/patch/catalog.js')

function source(options) {
  const p = build('Cut')
  const b = addPart(
    p,
    'take',
    'Tap',
    '',
    { asset: { id: 'deep' }, root: 48, clock: grainRead, ...options },
    { a: 0.1, s: 100 }
  )
  return { p, m: b.sources[0] }
}

function pulse(options) {
  const id = media.fromSamples(new Float32Array(48001).fill(0.5), 48000, 'Flat')
  return source({ asset: { id }, size: 100, seek: 50, skew: 10, spray: 0, gate: 1, ...options })
}

test('A strike plays one grain with its peak at the chosen point in either direction', () => {
  for (const reverse of [false, true]) {
    const { p, m } = pulse({
      gate: 2,
      start: reverse ? 100 : 0,
      end: reverse ? 0 : 100,
      pitch: 12,
      speed: 2,
      seek: 32,
      skew: reverse ? 80 : 10
    })
    const run = play(p, m)
    const { info, samples } = run(m.skew * 48)
    const [position, phase] = info().grains[m.id]
    assert.ok(Math.abs(position - (reverse ? 0.68 : 0.32)) < 5e-5)
    assert.ok(Math.abs(phase - 0.5) < 1e-6)
    assert.ok(samples.at(-1) > 0.01)
    assert.equal(run(4800).info().grains[m.id], undefined)
    assert.ok(run(9600).samples.every((x) => Math.abs(x) < 1e-6))
  }
})

test('Grains ignore a second peak in the gap and wait for a fresh crossing', () => {
  const { p, m } = pulse({ gap: 70 })
  assert.equal(route(p, 'pressure', m, 'trigger').amount, 100)
  const run = play(p, m)
  const { post, samples } = run(4800)
  assert.ok(samples.every((x) => !x))
  function step(value, n, fired) {
    post({ type: 'pressure', value })
    const frame = run(n).info()
    assert.equal(frame.levels[m.id].output, +fired)
    return frame.grains[m.id]
  }
  assert.equal(step(0.6, 480, true).length, 2)
  step(0.1, 720, false)
  assert.equal(step(0.6, 2880, false).length, 2)
  assert.equal(step(0.6, 1440, false), undefined)
  step(0.21, 240, false)
  step(0.6, 960, false)
  step(0, 96, false)
  assert.equal(step(0.79, 480, true).length, 2)
})

test('Fast triggers overlap without multiplying a sustained level', () => {
  const { p, m } = pulse()
  route(p, 'pressure', m, 'trigger')
  const run = play(p, m)
  const { post } = run(96)
  function press(value) {
    post({ type: 'pressure', value })
    return run(480)
  }
  const peak = Math.max(...press(0.75).samples)
  assert.ok(peak > 0.01)
  for (let i = 0; i < 4; ++i) {
    press(0)
    const { info, samples } = press(0.75)
    assert.equal(info().grains[m.id].length, 2 * (i + 2))
    assert.ok(Math.max(...samples) < peak * 1.02)
  }
})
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
