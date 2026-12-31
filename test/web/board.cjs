'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { deskSlots, placeChain, deskOrder } = require('../../src/editor/workspace/board.js')

const chain = ['tone', 'grain', 'filter', 'amp', 'echo', 'main']

test('A source brings the filters it drives beside it. Each editor gets one slot', () => {
  const [core, top, tine, mix, amp, a, b] = Array.from({ length: 7 }, (_, id) => ({
    id: String(id)
  }))
  const signal = [core, top, tine, mix, amp, a, b]
  assert.deepEqual(deskOrder(signal), signal)
  a.driver = b.driver = tine.id
  assert.deepEqual(deskOrder(signal), [core, top, tine, a, b, mix, amp])
})

test('Desk follows a branch through nested splits and leaves the mix order alone', () => {
  const node = (id) => ({ id })
  const a = node('a'),
    b = node('b'),
    c = node('c')
  const start = node('amp'),
    end = node('reverb')
  const split = (id, ...paths) => ({
    id,
    kind: 'parallel',
    lanes: paths.map((fx) => ({ fx }))
  })
  const inner = split('inner', [b], [c])
  const outer = split('outer', [a], [inner, end])
  const path = [outer, inner].map((stage) => ({ stage, lane: stage.lanes[1] }))
  const nodes = [start, outer, a, inner, b, c, end]
  const order = deskOrder(nodes, path)
  assert.deepEqual(order, [start, outer, inner, c, end, a, b])
  assert.deepEqual(outer.lanes[0].fx, [a])
  assert.deepEqual(inner.lanes[0].fx, [b])
  assert.deepEqual(deskOrder(nodes), nodes)
})

test('Desk starts in signal order and reserves space for a selection off the end', () => {
  const view = { focus: 'amp', slots: [], kept: [] }
  view.slots = deskSlots(view, chain, 4)
  assert.deepEqual(view.slots, chain.slice(0, 4))
  view.focus = 'main'
  assert.deepEqual(deskSlots(view, chain, 4), ['tone', 'grain', 'filter', 'main'])
})

test('An insert goes in signal order while pins and unrelated parts keep their seats', () => {
  const slots = ['osc', 'amp', 'echo', 'filter', 'other']
  const signal = ['osc', 'filter', 'amp', 'echo', 'main']
  assert.deepEqual(placeChain(slots, signal, []), ['osc', 'filter', 'amp', 'echo', 'other'])
  assert.deepEqual(placeChain(slots, signal, ['echo']), ['osc', 'filter', 'echo', 'amp', 'other'])
  const folded = ['osc', 'split', 'split', 'amp', 'filter', 'echo']
  assert.deepEqual(placeChain(slots, folded, []), ['osc', 'amp', 'filter', 'echo', 'other'])
})

test('a wide Desk can shrink past the previous focus and pinned positions', () => {
  const view = { focus: 'echo', kept: ['grain', 'main'], slots: chain }
  const next = deskSlots(view, chain, 2)
  assert.deepEqual(next, ['tone', 'grain', 'main', 'echo'])
  assert.deepEqual(deskSlots({ ...view, slots: next }, chain, 2), next)
})

test('pins can fill the visible area without trapping the selection', () => {
  const view = { focus: 'main', kept: chain.slice(0, 5), slots: chain }
  view.slots = deskSlots(view, chain, 1)
  assert.deepEqual(view.slots, chain)
  view.focus = 'another'
  assert.deepEqual(deskSlots(view, ['another', ...chain], 1), [...view.kept, 'another'])
})

test('repeated part changes and resizes retain valid positions and never grow holes', () => {
  const ids = Array.from({ length: 48 }, (_, i) => 'm' + i)
  const view = { kept: [], slots: [] }
  for (let i = 0; i < 96; ++i) {
    const n = (17 * i) % ids.length
    const candidates = [...ids.slice(n), ...ids.slice(0, n), ...ids]
    view.focus = candidates[0]
    view.kept = ids.slice(0, (5 * i) % 13)
    const visible = (i * 7) % 17
    const next = deskSlots(view, candidates, visible)
    const members = new Set(next)
    assert.equal(next.length, Math.max(4, visible, view.kept.length + 1))
    assert.equal(members.size, next.length)
    assert.ok(next.every((id) => ids.includes(id)))
    for (const id of [...view.kept, view.focus]) assert.ok(members.has(id))
    view.slots.slice(0, next.length).forEach((id, index) => {
      if (members.has(id)) assert.equal(next[index], id)
    })
    view.slots = next
  }
})
