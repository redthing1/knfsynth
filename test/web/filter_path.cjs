'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math, library } = require('./setup.cjs')
const { filterPath, responseOf } = require('../../src/editor/model/filter_path.js')
const { chain, insert } = require('../../src/editor/model/chain.js')
const { measure } = require('./support/response.cjs')

function verify(stages, frequencies) {
  const expected = responseOf(
    stages,
    frequencies.length,
    (m, k) => m[k],
    (m) => math.filterCurve(m, frequencies, 60, 48000)
  )
  for (const [i, f] of frequencies.entries()) {
    const point = expected.subarray(i * 2, i * 2 + 2)
    const result = measure(stages, f, 0.00001, 48000, point)
    assert.ok(result.error < 0.00005, f + ' Hz ' + JSON.stringify(result))
  }
}

test('The two edges in Pincer combine in series or cancel at a parallel join', () => {
  const { patch, other } = library.get('pincer').open()
  const [first, second] = patch.parts[0].fx
  const series = filterPath(patch, second)
  assert.deepEqual(series.stages, [first, second])
  verify(series.stages, [104, 184, 1800, 5412, 7888])

  const [stage] = other.parts[0].fx
  const path = filterPath(other, stage.lanes[1].fx[0])
  assert.deepEqual(path.splits, [stage])
  assert.equal(path.filters.length, 2)
  verify(path.stages, [104, 184, 1800, 5412, 7708])
})

test('A dry return, nested filters, levels, wet mix and bypass match the audio path', () => {
  const { other: p } = library.get('pincer').open()
  const b = p.parts[0]
  const split = b.fx[0]
  const extra = chain.branch(p, split)
  const inner = insert(p, extra, 'parallel', { mix: 61 })
  const first = insert(p, inner.lanes[0], 'sweep', { morph: 54, cut: 780 })
  const last = insert(p, b, 'filter', { cut: 9000, q: 21 })
  split.mix = 81
  split.lanes[1].level = 31
  const run = filterPath(p, first)
  assert.deepEqual(run.stages, [split, last])
  assert.deepEqual(run.splits, [split, inner])
  verify(run.stages, [920, 2800])
  split.lanes[0].on = 0
  last.on = 0
  verify(run.stages, [960])
  split.on = 0
  verify(run.stages, [960])
})

test('Only contiguous filters with a common input have one response', () => {
  const { patch: p, other } = library.get('pincer').open()
  const b = p.parts[0]
  const [hp, lp] = b.fx
  insert(p, b, 'drive', {}, 1)
  assert.equal(filterPath(p, lp), undefined)
  const end = insert(p, b, 'filter')
  assert.deepEqual(filterPath(p, lp).stages, [lp, end])
  assert.equal(filterPath(p, hp), undefined)

  const [stage] = other.parts[0].fx
  stage.kind = 'groups'
  assert.equal(filterPath(other, stage), undefined)
  assert.equal(filterPath(other, stage.lanes[0].fx[0]), undefined)
})
