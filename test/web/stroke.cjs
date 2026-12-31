'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { columnAt, columnStroke } = require('../../src/editor/model/stroke.js')

test('a pitch stroke lands on the same notes at any speed and in either direction', () => {
  for (const steps of [1, 4, 13, 19, 120]) {
    for (const reverse of [false, true]) {
      const notes = []
      const x = (t) => 0.1 + t * 0.8
      const y = (t) => 0.646 - t * 0.439
      const start = reverse ? 1 : 0
      const draw = columnStroke(5, { x: x(start), y: y(start) })
      for (let n = 1; n <= steps; n++) {
        const t = reverse ? 1 - n / steps : n / steps
        draw(x(t), y(t), (i, h) => (notes[i] = Math.round((1 - h) * 19)))
      }
      assert.deepEqual(notes, [7, 9, 11, 13, 15])
    }
  }
})

test('follow the tip, keep the centre when leaving and allow a vertical correction', () => {
  const row = []
  const draw = columnStroke(4)
  const move = (x, y) => draw(x, y, (i, h) => (row[i] = h))
  move(0, 0)
  move(0.25, 2)
  move(0.4375, 5)
  assert.deepEqual(row, [1, 5])
  move(0.4375, 5)
  move(0.625, 8)
  assert.deepEqual(row, [1, 4, 8])
  move(0.625, 6)
  move(0.125, 2)
  assert.deepEqual(row, [2, 4, 6])
  move(1, 9)
  assert.equal(row.length, 4)
  assert.equal(row[columnAt(1, 4)], 9)
})
