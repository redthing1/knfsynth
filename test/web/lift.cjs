'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play, difference } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert } = require('../../src/editor/model/compose.js')

test('Lift leaves the dry path intact and exposes each band by name', () => {
  const p = build('Bands')
  addPart(p, 'osc', 'Saw', '', { shape: 1 }, { s: 100 })
  const plain = play(p)(8192)
  const lift = insert(p, null, 'lift', { mix: 0, trim: 6 })
  const flat = play(p)(8192)
  assert.deepEqual(plain.samples, flat.samples)
  assert.deepEqual(plain.right, flat.right)
  lift.mix = 75
  const wet = play(p, lift, 'wet')(8192)
  const meter = wet.info().lift[lift.id]
  assert.ok(meter.gain.some((db) => Math.abs(db) > 0.5))
  assert.ok(meter.wetEnergy > 0 && meter.dryEnergy > 0)
  assert.equal(wet.info().lift[lift.id].dryEnergy, 0)
  const render = play(p)
  const split = [9, 234, 3058, 4891].flatMap((frames) => [...render(frames).samples])
  assert.deepEqual(Float32Array.from(split), wet.samples)
  const bands = ['low', 'mid', 'high'].map((band) => play(p, lift, band)(8192).samples)
  for (const [i, band] of bands.entries()) {
    assert.ok(band.some((x) => Math.abs(x) > 0.0001))
    assert.ok(difference(wet.samples, band) > 0.001)
    for (const above of bands.slice(i + 1)) assert.ok(difference(band, above) > 0.001)
  }
})
