'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { Desk } = require('../../src/editor/workspace/desk/positions.js')
const { adjacentSlot, deskColumns, deskSpace } = require('../../src/editor/workspace/desk/grid.js')

const order = ['felt', 'amp', 'vessel', 'lip', 'fire', 'edge']
const owner = { active: 0, pad: '', scope: '' }

function arrange(desk, path = order) {
  desk.arrange(path)
  return desk.current.slots
}

test('The same editors fit a short window across and a taller window in balanced rows', () => {
  const short = deskSpace({ clientWidth: 1600, clientHeight: 320 })
  const tall = deskSpace({ clientWidth: 1600, clientHeight: 610 })
  assert.equal(deskColumns(short, 3), 3)
  assert.equal(deskColumns(short, 4), 4)
  assert.equal(deskColumns(tall, 2), 2)
  assert.equal(deskColumns(tall, 3), 2)
  assert.equal(deskColumns(tall, 5), 3)
  assert.equal(deskColumns(tall, 6), 3)
  assert.equal(deskColumns(deskSpace({ clientWidth: 380, clientHeight: 750 }), 5), 1)
})

test('Up and down follow full, shared and expanded rows on screen', () => {
  const rows = (...counts) =>
    counts.flatMap((count, top) =>
      Array.from({ length: count }, (_, i) => ({ top, left: i / count, width: 1 / count }))
    )
  const partial = rows(3, 2)
  assert.equal(adjacentSlot(partial, 2, 'ArrowDown'), 4)
  assert.equal(adjacentSlot(partial, 3, 'ArrowUp'), 0)
  assert.equal(adjacentSlot(partial, 4, 'ArrowUp'), 2)
  assert.equal(adjacentSlot(partial, 4, 'ArrowDown'), -1)
  assert.equal(adjacentSlot(partial, 1, 'ArrowUp'), -1)

  const expanded = rows(2, 1, 3)
  assert.equal(adjacentSlot(expanded, 1, 'ArrowDown'), 2)
  assert.equal(adjacentSlot(expanded, 2, 'ArrowDown'), 4)
  assert.equal(adjacentSlot(expanded, 5, 'ArrowUp'), 2)
})

test('New editors join an unpinned desk in signal order, including after undo', () => {
  const desk = new Desk()
  const original = ['operator', 'comb', 'amp']
  const added = ['operator', 'osc', 'comb', 'amp']
  const filtered = ['operator', 'osc', 'filter', 'comb', 'amp']
  assert.deepEqual(arrange(desk, original), original)
  assert.deepEqual(arrange(desk, added), added)
  assert.deepEqual(arrange(desk, filtered), filtered)
  assert.deepEqual(arrange(desk, added), added)
  assert.deepEqual(arrange(desk, filtered), filtered)
})

test('Adding a source respects a pinned or hand-arranged desk', () => {
  const desk = new Desk()
  const original = ['operator', 'comb', 'amp']
  const added = ['operator', 'osc', 'comb', 'amp']
  arrange(desk, original)
  desk.pin('comb')
  assert.deepEqual(arrange(desk, added), [...original, 'osc'])
  desk.pin('comb')
  arrange(desk, original)
  desk.swap('amp', 'operator')
  assert.deepEqual(arrange(desk, added), ['amp', 'comb', 'operator', 'osc'])
})

test('A full part includes every branch, its mixer and the last processor', () => {
  const desk = new Desk()
  const path = ['felt', 'amp', 'shell', 'vessel', 'lip', 'fire', 'edge']
  assert.deepEqual(arrange(desk, path), path)
  desk.swap('edge', 'felt')
  assert.deepEqual(arrange(desk, path.toReversed()), [
    'edge',
    'amp',
    'shell',
    'vessel',
    'lip',
    'fire',
    'felt'
  ])
  assert.deepEqual(arrange(desk, path.slice(0, -1)), path.slice(1, -1).concat('felt'))
})

test('An older partial desk fills its gaps without losing a deliberate swap', () => {
  const desk = new Desk()
  desk.current.slots = ['felt', 'amp', 'fire', 'edge']
  assert.deepEqual(arrange(desk), order)
  desk.current.slots = ['edge', 'amp', 'vessel', 'lip']
  assert.deepEqual(arrange(desk), ['edge', 'amp', 'vessel', 'lip', 'felt', 'fire'])
})

test('Pins from another part add references without displacing any local editor', () => {
  const desk = new Desk()
  desk.enter(owner, 'mallet')
  for (const id of arrange(desk)) desk.pin(id)
  desk.enter(owner, 'strings')
  const strings = ['bow', 'string', 'filter']
  assert.deepEqual(arrange(desk, strings), [...order, ...strings])
  desk.pin('felt')
  assert.deepEqual(arrange(desk, strings), [...order.slice(1), ...strings])
})

test('A part, stroke and comparison side recover their own arrangements', () => {
  const desk = new Desk()
  const kit = { active: 0, pad: 'rim', scope: 'A' }
  desk.enter(kit, 'mallet')
  const previous = [...arrange(desk)]
  desk.current.scroll = 348
  desk.pin('vessel')
  desk.enter(kit, 'another')
  assert.deepEqual(arrange(desk, ['hit', 'tone']), ['vessel', 'hit', 'tone'])
  for (const change of [{ pad: 'body' }, { active: 1 }, { scope: 'B' }]) {
    desk.enter({ ...kit, ...change }, 'mallet')
    assert.deepEqual(desk.kept, [])
    arrange(desk)
  }
  desk.enter(kit, 'mallet')
  assert.deepEqual(desk.kept, ['vessel'])
  assert.deepEqual(arrange(desk), previous)
  assert.equal(desk.current.scroll, 348)
})

test('Editing a foreign pin keeps the working part until explicitly switching desks', () => {
  const desk = new Desk()
  desk.enter(owner, 'mallet')
  const mallet = [...arrange(desk)]
  desk.pin('lip')
  desk.enter(owner, 'strings')
  const strings = ['bow', 'string', 'filter', 'amp']
  const positions = [...arrange(desk, strings)]

  desk.enter(owner, 'mallet', 'lip')
  assert.equal(desk.owner, 'strings')
  assert.deepEqual(arrange(desk, strings), positions)

  desk.enter(owner, 'mallet')
  assert.equal(desk.owner, 'mallet')
  assert.deepEqual(arrange(desk), mallet)
  desk.enter({ ...owner, active: 1 }, 'strings', 'lip')
  assert.equal(desk.owner, 'strings')
})
