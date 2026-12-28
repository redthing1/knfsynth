'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { limits } = require('../../src/knf/patch/catalog.js')
const { addPart } = require('../../src/editor/model/compose.js')
const { contact } = require('../../src/editor/model/contact.js')
const { build } = require('../../src/editor/model/create.js')
const { validate } = require('../../src/editor/model/material.js')
const { difference } = require('./support/stereo.cjs')

test('A contact gesture moves on one axis without rounding the other', () => {
  const tap = { ...contact.make(), at: 7.123, level: -25.132 }
  assert.deepEqual(contact.move(tap, 'place', -2, 0), { at: 5.12, level: tap.level })
  assert.deepEqual(contact.move(tap, 'place', 0, -2), { at: tap.at, level: -100 })
  assert.deepEqual(contact.move(tap, 'tail', -9, 0), { decay: 0.08 })
  assert.deepEqual(contact.move(tap, 'rise', 8, 0), { rise: 8.28 })
})

test('Additional bands have independent grains. A duplicate keeps its noise and edits separately', () => {
  const points = [{ ...contact.make([], 2, true), name: 'Mute' }]
  contact.add(points, 0, 'copy', 0)
  contact.add(points, 1, 'band', 3)
  assert.equal(points[1].at, 0)
  assert.equal(points[1].seed, points[0].seed)
  assert.notEqual(points[1].seed, points[2].seed)
  assert.notEqual(points[1].name, points[0].name)
  points[1].hz = 840
  assert.notEqual(points[0].hz, 840)
  while (points.length < limits.contacts) contact.add(points, 0, 'tap')
  assert.throws(() => contact.add(points, 0, 'band'))
})

test('The pitch curve and envelope show independent clocks under transposition and stretch', () => {
  const p = { ...contact.make(), at: 2, rise: 1, decay: 40, hz: 110, bend: 12, sweep: 6 }
  const v = math.contact({ track: 100, stretch: 2 }, p, 72, 150)
  assert.deepEqual([v.at, v.rise, v.decay, v.sweep], [6, 3, 120, 18])
  assert.deepEqual([...v.samples.slice(0, 3)], [0, 1, 440])
  assert.deepEqual([...v.samples.slice(-3)], [1, 0, 220])
  assert.equal(v.samples[(3 * v.steps) / 2 + 2], 275)
})

test('The strike preview sums the two selected outputs, including complete cancellation', () => {
  const p = contact.make([], 2, true)
  const q = { ...p, at: 4, level: -23 }
  const render = (point, outlet = 0, seed = 4) => math.contactWave([p, point], seed, 30, outlet)
  const first = render(q, 1)
  const second = render(q, 2)
  assert.ok(first.some((x) => x !== 0))
  assert.ok(first.slice(0, 96).every((x) => x === 0))
  assert.equal(
    difference(
      render(q),
      first.map((x, i) => x + second[i])
    ),
    0
  )
  assert.ok(difference(first, render(q, 1, 5)) > 0.01)
  assert.ok(render({ ...p, level: -p.level }).every((x) => x === 0))
})

test('The document reader rejects malformed contact drawings', () => {
  const p = build('Strike')
  const m = addPart(p, 'contact', 'Skin').sources[0]
  const tap = contact.make()
  m.contacts = Array.from({ length: limits.contacts }, () => ({ ...tap }))
  validate(p)
  for (const invalid of [
    [],
    [...m.contacts, tap],
    [{ ...tap, level: -101 }],
    [{ ...tap, seed: 1.42 }],
    [{ ...tap, rise: 0 }],
    [{ ...tap, at: -1 }],
    [{ ...tap, name: 1 }]
  ]) {
    m.contacts = invalid
    assert.throws(() => validate(p))
  }
})
