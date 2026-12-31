'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { validate } = require('../../src/editor/model/material.js')
const { math } = require('./setup.cjs')
const { limits } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart } = require('../../src/editor/model/compose.js')
const { difference, play } = require('./support/stereo.cjs')

function source() {
  const p = build('Reed')
  const b = addPart(
    p,
    'wave',
    'Reed',
    '',
    { unison: 3, width: 25, level: 15, split: 3, morph: 50, low: 68, top: 87 },
    { s: 100 }
  )
  const [m] = b.sources
  const row = () => Array(limits.harmonics).fill(0)
  m.frames = [row(), row(), row()]
  m.frames[0][0] = 0.9
  m.frames[1][1] = 0.3
  m.frames[0][3] = 0.7
  m.frames[2][0] = -1
  m.frames[2][1] = 1
  return { p, m }
}

test('each harmonic can take its own path between the same two ends', () => {
  const { p, m } = source()
  validate(p)
  const levels = (morph) => Array.from(math.levels({ ...m, morph }))
  assert.deepEqual(levels(0), m.frames[0])
  assert.ok(difference(levels(100), m.frames[1]) < 1e-15)
  const [low, second, , high] = levels(50)
  assert.ok(low > 0.86 && low < 0.9)
  assert.ok(second > 0.28 && second < 0.3)
  assert.equal(high, 0.35)
  m.frames.pop()
  assert.ok(difference(levels(50).slice(0, 4), [0.45, 0.15, 0, 0.35]) < 1e-15)
  validate(p)
})

test('time offsets are signed and have exactly one entry per harmonic', () => {
  const { p, m } = source()
  m.frames[2][3] = -1.01
  assert.throws(() => validate(p))
  m.frames[2][3] = 1.01
  assert.throws(() => validate(p))
  m.frames[2][3] = 0
  m.frames[2].pop()
  assert.throws(() => validate(p))
})

test('isolated harmonics sum to the stereo signal across a split and unison', () => {
  const { p, m } = source()
  const all = play(p, m)(4096)
  const parts = [0, 1, 2, 3].map((i) => play(p, m, 'harmonic', i)(4096))
  for (const channel of ['samples', 'right']) {
    assert.equal(Math.max(...parts[2][channel]), 0)
    for (const i of [0, 1, 3]) assert.ok(Math.max(...parts[i][channel]) > 0.01)
    const sum = all[channel].map((_, i) => parts.reduce((x, b) => x + b[channel][i], 0))
    assert.ok(difference(sum, all[channel]) < 1e-6)
  }
})

test('repainting Pace and reversing Morph keep a lifted harmonic on the same clock', () => {
  const { p, m } = source()
  const stems = [play(p, m), ...[0, 1, 3].map((i) => play(p, m, 'harmonic', i))]
  const send = stems.map((run) => run(633).post)
  function change(key, value, frames) {
    for (const post of send) post({ type: 'panel', changes: [{ id: m.id, key, value }] })
    const [out, ...heard] = stems.map((run) => run(frames))
    for (const side of ['samples', 'right']) {
      const sum = out[side].map((_, i) => heard.reduce((x, b) => x + b[side][i], 0))
      assert.ok(difference(out[side], sum) < 1e-6)
    }
    return heard[1].samples
  }
  change('morph', 84, 17)
  change('morph', 47, 181)
  const levels = structuredClone(m.frames)
  levels[2][1] = -1
  const second = change('frames', levels, 1000)
  assert.ok(Math.max(...second.slice(0, 64)) > 0.01)
  assert.ok(Math.max(...second.slice(500)) < 0.004)
})
