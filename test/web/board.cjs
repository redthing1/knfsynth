'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { Desk } = require('../../src/editor/workspace/desk/positions.js')
const { adjacentSlot, deskColumns, deskSpace } = require('../../src/editor/workspace/desk/grid.js')

const order = ['felt', 'amp', 'vessel', 'lip', 'fire', 'edge']
const owner = { active: 0, pad: '', scope: '' }

function open(desk, focus, capacity = 4, path = order) {
  desk.arrange(new Set(path), path, focus, capacity)
  return desk.current.slots
}

test('The same editors fit a short window across and a taller window in balanced rows', () => {
  const short = deskSpace({ clientWidth: 1600, clientHeight: 320 })
  const tall = deskSpace({ clientWidth: 1600, clientHeight: 610 })
  assert.equal(tall.capacity, short.capacity)
  assert.equal(deskColumns(short, 3), 3)
  assert.equal(deskColumns(short, 4), 4)
  assert.equal(deskColumns(tall, 2), 2)
  assert.equal(deskColumns(tall, 3), 2)
  assert.equal(deskColumns(tall, 5), 3)
  assert.equal(deskColumns(tall, 6), 3)
  assert.equal(deskColumns(deskSpace({ clientWidth: 380, clientHeight: 750 }), 5), 1)
})

test('Up and down follow the editors that share the last row', () => {
  assert.equal(adjacentSlot(1, 3, 2, 'ArrowDown'), 2)
  assert.equal(adjacentSlot(2, 5, 3, 'ArrowDown'), 4)
  assert.equal(adjacentSlot(3, 5, 3, 'ArrowUp'), 0)
  assert.equal(adjacentSlot(4, 5, 3, 'ArrowUp'), 2)
  assert.equal(adjacentSlot(4, 5, 3, 'ArrowDown'), -1)
  assert.equal(adjacentSlot(1, 5, 3, 'ArrowUp'), -1)
})

test('New editors join an unpinned desk in signal order, including after undo', () => {
  const desk = new Desk()
  const original = ['operator', 'comb', 'amp']
  const added = ['operator', 'osc', 'comb', 'amp']
  const filtered = ['operator', 'osc', 'filter', 'comb', 'amp']
  assert.deepEqual(open(desk, 'comb', 5, original), original)
  assert.deepEqual(open(desk, 'osc', 5, added), added)
  assert.deepEqual(open(desk, 'filter', 5, filtered), filtered)
  assert.deepEqual(open(desk, 'osc', 5, added), added)
  assert.deepEqual(open(desk, 'osc', 5, filtered), filtered)
})

test('Adding a source respects a pinned or hand-arranged desk', () => {
  const desk = new Desk()
  const original = ['operator', 'comb', 'amp']
  const added = ['operator', 'osc', 'comb', 'amp']
  open(desk, 'comb', 4, original)
  desk.pin('comb')
  assert.deepEqual(open(desk, 'osc', 4, added), [...original, 'osc'])
  desk.pin('comb')
  open(desk, 'comb', 4, original)
  desk.swap('amp', 'operator')
  assert.deepEqual(open(desk, 'osc', 4, added), ['amp', 'comb', 'operator', 'osc'])
})

test('Following two branches replaces only the working editor and preserves the way back', () => {
  const desk = new Desk()
  desk.enter(owner, 'mallet')
  assert.deepEqual(open(desk, 'felt'), order.slice(0, 4))
  assert.deepEqual(open(desk, 'edge'), ['edge', 'amp', 'vessel', 'lip'])
  Object.assign(desk.current, { field: 'edge.cut', scroll: 153 })
  assert.deepEqual(open(desk, 'fire'), ['fire', 'amp', 'vessel', 'lip'])
  assert.deepEqual(desk.back(), { from: 'edge', to: 'fire', scroll: 153, field: 'edge.cut' })
  assert.deepEqual(desk.current.slots, ['edge', 'amp', 'vessel', 'lip'])
  assert.equal(desk.back().from, 'felt')
  assert.deepEqual(desk.current.slots, order.slice(0, 4))
  assert.equal(desk.back(), undefined)
})

test('Entering a mixer or a late processor directly leaves no phantom editor behind it', () => {
  const desk = new Desk()
  desk.enter(owner, 'bus')
  desk.arrange(new Set(['mix', ...order]), order, 'mix', 4)
  assert.deepEqual(desk.current.slots, ['mix', 'felt', 'amp', 'vessel'])
  assert.equal(desk.back(), undefined)

  desk.enter(owner, 'mallet')
  assert.ok(open(desk, 'edge').includes('edge'))
  assert.equal(desk.back(), undefined)
})

test('Pinning, refocusing, resizing and reordering the signal leave neighbours in place', () => {
  const desk = new Desk()
  const first = [...open(desk, 'vessel')]
  desk.pin('lip')
  desk.select('lip')
  assert.deepEqual(open(desk, 'lip', 2), first)
  assert.deepEqual(open(desk, 'fire', 2), ['felt', 'amp', 'fire', 'lip'])
  desk.swap('fire', 'amp')
  const next = ['felt', 'fire', 'amp', 'lip']
  assert.deepEqual(open(desk, 'fire', 4, order.toReversed()), next)
  assert.deepEqual(open(desk, 'fire', 6), [...next, 'vessel', 'edge'])
  assert.equal(desk.previous, undefined)
  assert.deepEqual(open(desk, 'fire', 1), [...next, 'vessel', 'edge'])
})

test('All positions pinned leaves a single reusable visiting position', () => {
  const desk = new Desk()
  const kept = open(desk, 'felt').slice()
  for (const id of kept) desk.pin(id)
  assert.deepEqual(open(desk, 'fire'), [...kept, 'fire'])
  assert.deepEqual(open(desk, 'edge'), [...kept, 'edge'])
  desk.pin('edge')
  assert.equal(desk.previous, undefined)
  desk.pin('edge')
  assert.equal(desk.back().from, 'fire')
})

test('A part, stroke and comparison side recover their own arrangements', () => {
  const desk = new Desk()
  const kit = { active: 0, pad: 'rim', scope: 'A' }
  desk.enter(kit, 'mallet')
  const previous = [...open(desk, 'felt')]
  desk.pin('vessel')
  desk.enter(kit, 'another')
  assert.deepEqual(open(desk, 'hit', 4, ['hit', 'tone']), ['vessel', 'hit', 'tone'])
  for (const change of [{ pad: 'body' }, { active: 1 }, { scope: 'B' }]) {
    desk.enter({ ...kit, ...change }, 'mallet')
    assert.deepEqual(desk.kept, [])
    open(desk, 'edge')
  }
  desk.enter(kit, 'mallet')
  assert.deepEqual(desk.kept, ['vessel'])
  assert.deepEqual(open(desk, 'felt'), previous)
})

test('Editing a foreign pin keeps the working part until explicitly switching desks', () => {
  const desk = new Desk()
  desk.enter(owner, 'mallet')
  const mallet = [...open(desk, 'felt')]
  desk.pin('lip')
  desk.enter(owner, 'strings')
  const strings = ['bow', 'string', 'filter', 'amp']
  const positions = [...open(desk, 'bow', 4, strings)]

  desk.enter(owner, 'mallet', 'lip')
  assert.equal(desk.owner, 'strings')
  assert.deepEqual(open(desk, 'lip', 4, strings), positions)
  assert.equal(desk.current.cursor, 'bow')

  desk.enter(owner, 'mallet')
  assert.equal(desk.owner, 'mallet')
  assert.deepEqual(open(desk, 'lip'), mallet)
  desk.enter({ ...owner, active: 1 }, 'strings', 'lip')
  assert.equal(desk.owner, 'strings')
})

test('Deleting a visited processor forgets its return without stale controls', () => {
  const desk = new Desk()
  open(desk, 'felt')
  open(desk, 'edge')
  open(desk, 'fire')
  open(desk, 'fire', 4, order.slice(0, -1))
  assert.equal(desk.previous, undefined)
  assert.ok(!desk.current.slots.includes('edge'))
})
