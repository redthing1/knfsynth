'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { play } = require('./support/stereo.cjs')
const { filterEngines } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert } = require('../../src/editor/model/compose.js')
const { Session } = require('../../src/editor/model/session.js')
const { WetLevels, levelWindow } = require('../../src/editor/model/levels.js')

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
