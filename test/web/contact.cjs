'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math, library } = require('./setup.cjs')
const { limits } = require('../../src/knf/patch/catalog.js')
const { addPart } = require('../../src/editor/model/compose.js')
const { contact } = require('../../src/editor/model/contact.js')
const { capture, shape, dragGroup } = require('../../src/editor/model/contact_group.js')
const { build } = require('../../src/editor/model/create.js')
const { validate } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')
const { difference, play } = require('./support/stereo.cjs')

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

test('Range edits keep the original anchor and a sparse selection never loses its last row', () => {
  const pick = (view, i, mode) => contact.select(view, 6, i, mode)
  const start = pick({}, 3)
  const range = pick(start, 1, 'range')
  assert.deepEqual(range.indices, [1, 2, 3])
  assert.deepEqual(pick(range, 4, 'range').indices, [3, 4])
  const sparse = pick(range, 2, 'toggle')
  assert.deepEqual(sparse.indices, [1, 3])
  assert.deepEqual(pick(start, 3, 'toggle').indices, [3])
  assert.deepEqual(pick(sparse, 1, 'all').indices, [0, 1, 2, 3, 4, 5])
})

test('A group moves and scales from one snapshot, preserving signed gains and band ratios', () => {
  const points = [
    { ...contact.make(), name: 'Tip', at: 3, rise: 1, decay: 8, hz: 200, level: -40 },
    contact.make([], 2, true),
    { ...contact.make([], 9, true), name: 'Air', rise: 2, decay: 20, hz: 4000, level: 20 }
  ]
  const fixed = { ...points[1] }
  const base = capture(points, [0, 2])
  shape(points, base, { at: 500, level: 0 })
  assert.deepEqual(
    points.map((p) => p.at),
    [494, 2, 500]
  )
  shape(points, base, { at: 4, level: 80, hz: base.hz / 2 })
  assert.deepEqual(
    points.map((p) => p.level),
    [-80, fixed.level, 40]
  )
  assert.deepEqual(
    points.map((p) => p.at),
    [4, 2, 10]
  )
  assert.deepEqual(
    points.map((p) => p.hz),
    [100, fixed.hz, 2000]
  )
  assert.equal(points[2].width, 800)
  assert.deepEqual(points[1], fixed)
  shape(points, base, dragGroup(base, 2, 'tail', -base.span / 2, 0))
  assert.deepEqual(
    points.map((p) => p.at),
    [3, 2, 6]
  )
  assert.equal(points[0].rise, 0.5)
  assert.equal(points[2].decay, 10)
  assert.equal(points[2].sweep, 2)
  assert.equal(points[2].hz, 2000)
  contact.add(points, 2, 'copy', 10, [0, 2])
  assert.deepEqual(
    points.slice(3).map((p) => p.name),
    ['Tip 2', 'Air 2']
  )
  assert.equal(points[4].at - points[3].at, 3)
  assert.equal(points[4].seed, points[2].seed)
})

test('The selected contacts sound identical to the same drawing without the other rows', () => {
  const patch = build('Hits')
  const m = addPart(patch, 'contact').sources[0]
  const points = Array.from({ length: limits.contacts }, (_, i) => ({
    ...contact.make([], i / 3, i % 2),
    seed: i + 1,
    level: i % 3 ? 12 : -8
  }))
  m.contacts = points
  const indices = [0, 3, limits.contacts - 1]
  const preview = math.contactWave(points, 17, 40, contact.mask(indices))
  const sound = play(patch, m, 'contact', indices)(2048).samples
  m.contacts = indices.map((i) => points[i])
  assert.ok(sound.some((sample) => sample !== 0))
  assert.equal(difference(sound, play(patch, m)(2048).samples), 0)
  assert.equal(difference(preview, math.contactWave(m.contacts, 17, 40)), 0)
})

test('One group drag on an alternate stroke undoes as one local edit', () => {
  const { patch } = library.get('palm').open()
  const s = new Session(patch)
  s.select(s.pad, 'B')
  const m = s.group[0].sources.find((x) => x.kind === 'contact')
  const before = structuredClone(s.p)
  const origin = capture(s.val(m, 'contacts'), [0, 2])
  s.begin('Shape contacts')
  for (const level of [20, 45, 38]) s.reshape(m, (points) => shape(points, origin, { level }))
  s.finish()
  const after = structuredClone(s.p)
  assert.deepEqual(m.contacts, before.parts[0].sources.find((x) => x.id === m.id).contacts)
  assert.notDeepEqual(after.local, before.local)
  s.undo()
  assert.deepEqual(s.p, before)
  s.undo(true)
  assert.deepEqual(s.p, after)
})
