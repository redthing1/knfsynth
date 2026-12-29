'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert } = require('../../src/editor/model/compose.js')
const { play } = require('./support/stereo.cjs')
const { defs } = require('../../src/knf/patch/catalog.js')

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
