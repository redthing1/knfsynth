'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { play } = require('./support/stereo.cjs')
const { filterEngines } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert } = require('../../src/editor/model/compose.js')
const { Session } = require('../../src/editor/model/session.js')
const { WetLevels, levelWindow, meterFrame } = require('../../src/editor/model/levels.js')

test('a short strike between paints keeps its peaks and the latest positions', () => {
  const first = {
    revision: 2,
    seconds: 1,
    scope: 'n1B',
    peak: 0.8,
    position: 1,
    loss: { n4: 8 },
    cells: { n9: 2 },
    levels: { n7: { input: 1, output: 0 } },
    outlets: { n3: Float64Array.of(0.5, 0.125) }
  }
  const last = {
    ...first,
    seconds: 1.04,
    peak: 0.6,
    position: 2,
    loss: { n4: 0.2, n6: 3 },
    cells: {},
    levels: { n7: { input: 0.4, output: 1 } },
    outlets: { n3: Float64Array.of(0.25, 0.25) }
  }
  const paint = meterFrame(first, last)
  assert.equal(paint.peak, 0.8)
  assert.equal(paint.position, 2)
  assert.deepEqual(paint.loss, { n4: 8, n6: 3 })
  assert.deepEqual(paint.cells, first.cells)
  assert.deepEqual(paint.levels.n7, { input: 1, output: 1 })
  assert.deepEqual(paint.outlets.n3, Float64Array.of(0.5, 0.25))
  assert.equal(last.outlets.n3[0], 0.25)
  for (const change of [
    { seconds: 1.11 },
    { seconds: 0 },
    { revision: 3 },
    { scope: 'n1A' },
    { preview: true }
  ]) {
    const fresh = { ...last, ...change }
    assert.equal(meterFrame(paint, fresh), fresh)
  }
})

test('a wet match predicts the output at full mix from either side of the amp', () => {
  for (const kind of [...filterEngines, 'drive']) {
    for (const bus of [false, true]) {
      const p = build('Trim')
      const b = addPart(p, 'osc', 'Tone', '', { shape: 0, level: 56 }, { a: 0.25, s: 100, pan: 54 })
      const m = insert(
        p,
        bus ? null : b,
        kind,
        kind === 'drive' ? { type: 2, drive: 22 } : { cut: 1050, q: 46 }
      )
      if ('push' in m) m.push = 22

      function take(trim, mix) {
        Object.assign(m, { trim, mix })
        const run = play(p)
        run(1024).info()
        const { samples, right, info } = run(4096)
        const energy = samples.reduce((sum, v, i) => sum + v * v + right[i] * right[i], 0)
        const level = levelWindow()
        level.update(0, info().balance[m.id])
        assert.deepEqual(info().balance, {})
        return { db: 10 * Math.log10(energy), target: level.trim }
      }

      const { target } = take(-6, 33)
      assert.ok(Number.isFinite(target))
      assert.equal(take(0, 100).target, target)
      const matched = take(target, 100)
      m.on = 0
      const dry = take(0, 100)
      assert.equal(dry.target, undefined)
      assert.ok(Math.abs(matched.db - dry.db) < 0.08, kind)
    }
  }
})

test('a comparison survives silence and previews but belongs to its circuit and stroke', () => {
  const p = library.get('palm').open().patch
  const b = p.parts[0]
  const { id } = insert(p, b, 'ladder')
  const s = new Session(p)
  const m = s.byId.get(id)
  const levels = new WetLevels()
  const trim = () => levels.trim(s, m)
  function hear(seconds, wetEnergy, options = {}) {
    const balance = { [id]: { dryEnergy: 1, wetEnergy } }
    levels.hear(s, { seconds, balance, count: 1, age: 0, scope: b.pad + 'A', ...options })
  }
  s.select(b.pad, 'A')
  hear(1, 0.25)
  assert.equal(trim(), 6)
  hear(2, 1, { preview: true })
  hear(4, 1, { age: 2400, gate: 2100 })
  assert.equal(trim(), 6)
  hear(4.1, 1, { age: 12, gate: 8 })
  assert.equal(trim(), 0)
  s.param(m, 'mix').set(38)
  s.param(m, 'trim').set(2)
  assert.equal(trim(), 0)
  s.select(b.pad, 'B')
  hear(4.3, 0.5)
  assert.equal(trim(), undefined)
  hear(4.4, 0.5, { scope: b.pad + 'B' })
  assert.equal(trim(), 3)
  s.param(m, 'push').set(28)
  assert.equal(trim(), undefined)
})
