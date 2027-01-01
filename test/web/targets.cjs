'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { chain } = require('../../src/editor/model/chain.js')
const { addPart, addSource, insert, route } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { groups } = require('../../src/editor/model/groups.js')
const { sourceTarget, targets } = require('../../src/editor/workspace/path/targets.js')

test('the single oscillator and its wire point to the same gap before Amp', () => {
  const p = build('Solo')
  const part = addPart(p, 'osc', 'One')
  const [source] = part.sources
  const start = sourceTarget(part, source)
  assert.deepEqual(start, { owner: part, index: 0 })
  const model = targets(p, part, start)
  assert.deepEqual(model.first, start)
  assert.equal(model.available.length, 1)
  assert.deepEqual(model.nearby(start), [])
})

test('a source, its neighbour and the sum stay available through a growing chain', () => {
  const p = build('Pair')
  const part = addPart(p, 'osc', 'Two')
  const [a] = part.sources
  const b = addSource(p, part, 'osc')
  function compare(choices, join) {
    const model = targets(p, part, sourceTarget(part, a))
    assert.equal(model.first.owner, choices[0])
    assert.equal(model.nearby(model.first).length, 3)
    for (const candidate of model.nearby(model.first)) {
      const nearby = model.nearby(candidate.path)
      assert.deepEqual(
        nearby.map((item) => item.path.owner.id),
        choices.map((m) => m.id)
      )
      assert.equal(nearby.at(-1).index, join)
      assert.equal(nearby.at(-1).name, 'Both')
    }
  }
  compare([a, b, part], 0)
  const low = groups.addSources(p, part, [a])
  insert(p, low, 'filter')
  insert(p, low, 'drive')
  compare([low, b, part], 1)
  const high = groups.addSources(p, part, [b])
  insert(p, high, 'sweep')
  compare([low, high, part], 1)
  assert.deepEqual([...chain.sourceLanes(p, part).values()], [a, b])
  route(p, 'velocity', high, 'level', 30)
  assert.equal(chain.sourceLanes(p, part), undefined)
})

test('rest and band can be compared without changing the original insert', () => {
  const p = build('Bands')
  const part = addPart(p, 'table', 'Tone')
  const [osc] = part.sources
  osc.bandOutput = ''
  const original = sourceTarget(part, osc, true)
  const model = targets(p, part, original)
  assert.equal(model.first.band, true)
  const [rest, band, both] = model.nearby(model.first)
  assert.equal(rest.path.owner, osc)
  assert.equal(rest.path.band, undefined)
  assert.equal(band.path, model.first)
  assert.equal(both.path.owner, part)
  assert.equal(both.path.band, undefined)
  model.first.index = 1
  assert.equal(original.index, 0)
})

test('a nested split compares its own branches and rejoins inside its parent', () => {
  const p = build('Paths')
  const part = addPart(p, 'osc', 'Signal')
  const outer = insert(p, part, 'parallel')
  const lane = outer.lanes[1]
  insert(p, lane, 'drive')
  const inner = insert(p, lane, 'parallel')
  insert(p, lane, 'filter')
  chain.branch(p, inner, 0)
  const model = targets(p, part, { owner: inner })
  const choices = model.nearby(model.first)
  const before = choices[0]
  const joined = choices.at(-1)
  assert.equal(before.path.owner, lane)
  assert.equal(before.index, 1)
  assert.equal(joined.path.owner, lane)
  assert.equal(joined.index, 2)
  assert.deepEqual(
    choices.slice(1, -2).map(({ path }) => path.owner),
    inner.lanes
  )
  assert.equal(choices.at(-2).path, model.first)
  joined.path.index = joined.index
  assert.equal(model.nearby(joined.path), choices)
})
