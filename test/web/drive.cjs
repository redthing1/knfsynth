'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert } = require('../../src/editor/model/compose.js')
const { play } = require('./support/stereo.cjs')
const { defs, chebyshevDrive, driveHarmonics } = require('../../src/knf/patch/catalog.js')

for (const shared of [false, true]) {
  const where = shared ? 'on the bus' : 'on one voice'
  test('Drive follows both polarities at its own input ' + where, () => {
    const patch = build('Curve')
    const part = addPart(
      patch,
      'osc',
      'Core',
      '',
      { shape: 0, level: 56 },
      { a: 0.25, s: 100, pan: 100 }
    )
    const chain = shared ? null : part
    const first = insert(patch, chain, 'drive', { type: 2, drive: 16, mix: 100 })
    const next = insert(patch, chain, 'drive', { mix: 0 })
    const off = insert(patch, chain, 'drive', { on: 0 })
    const { info } = play(patch)(2048)
    const { excursion } = info()
    const before = excursion[first.id]
    const after = excursion[next.id]
    assert.ok(before.low < -0.2 && Math.abs(before.low + before.high) < 0.001)
    assert.ok(after.high > 0.2 && -after.low > 2 * after.high)
    assert.equal(excursion[off.id], undefined)
    assert.deepEqual(info().excursion, {})
  })
}

test('the Drive plot includes level and mix, with a common zero crossing', () => {
  const { math } = require('./setup.cjs')
  for (const type of defs.drive.type.options.keys()) {
    const wet = math.drive({ type, drive: 12, mix: 100, trim: -3 }).slice()
    const mixed = math.drive({ type, drive: 12, mix: 40, trim: -3 })
    assert.equal(wet[(wet.length - 1) / 2], 0)
    for (const [i, y] of mixed.entries()) {
      const x = (2 * i) / (mixed.length - 1) - 1
      assert.ok(Math.abs(y - 0.6 * x - 0.4 * wet[i]) < 1e-6)
    }
  }
})

const silent = Object.fromEntries(driveHarmonics.map((key) => [key, 0]))
const harmonic = { ...silent, type: chebyshevDrive, drive: 36, mix: 100, trim: 0 }

test('Drive scales the harmonic mix once and centres the plot for its input peak', () => {
  const { math } = require('./setup.cjs')
  const m = { ...harmonic, h1: 100, h2: -100 }
  const span = 10 ** (-m.drive / 20)
  assert.ok(Math.abs(math.driveScale(m) - Math.SQRT1_2) < 1e-9)
  assert.equal(math.driveScale({ ...m, h1: 50, h2: -50 }), 1)

  const wave = math.drive(m, span, span)
  for (const [i, value] of wave.entries()) {
    const x = (2 * i) / (wave.length - 1) - 1
    assert.ok(Math.abs(value - (x - 2 * x * x + 1) * Math.SQRT1_2) < 1e-6)
  }

  // a sine reaching twice the unit interval spends two thirds of its cycle clipped.
  const over = math.drive({ ...harmonic, h2: 100 }, 2 * span, span)
  const meanSquare = 4 / 3 - Math.sqrt(3) / Math.PI
  assert.ok(Math.abs(over[(over.length - 1) / 2] + 2 * meanSquare) < 1e-6)
})

test('the signed harmonic reaches a playing insert', () => {
  const patch = build('Overtone')
  const part = addPart(patch, 'osc', 'Sine', '', { shape: 0, level: 55 })
  const m = insert(patch, part, 'drive', { ...harmonic, drive: 6, h2: 65 })
  const up = play(patch)(4096).samples
  m.h2 = -65
  const down = play(patch)(4096).samples
  assert.ok(up.some((x) => x > 0.01))
  assert.ok(up.every((x, i) => Math.abs(x + down[i]) < 1e-6))
})
