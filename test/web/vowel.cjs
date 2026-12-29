'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, math } = require('./setup.cjs')
const { create } = require('../../src/editor/model/create.js')
const { measure } = require('./support/response.cjs')
const { vowelType } = require('../../src/knf/patch/catalog.js')
const { vowels, vowelAt, moveFormant } = require('../../src/editor/model/vowels.js')
const { available } = require('../../src/editor/model/assignment.js')
const { media } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')
const { route } = require('../../src/editor/model/compose.js')

test('The two peaks track together and the plot follows both through a crossing', () => {
  const m = create('filter', 'n1', 'Vowels', {
    type: vowelType,
    cut: 400,
    ratio: 3,
    q: 79,
    key: 100
  })
  assert.deepEqual(math.filterPitches(m, 72), { cutoff: 800, second: 2400, ring: 0 })
  for (const ratio of [0.5, 1, 3, 8]) {
    for (const balance of [-100, 0, 57, 100]) {
      Object.assign(m, { ratio, balance })
      for (const f of [400, 400 * ratio, 4280]) assert.ok(measure(m, f).error < 0.00001)
    }
  }
  const peak = (f) => Math.hypot(...math.transfer(m, f, 60, 48000))
  assert.ok(peak(3200) > 40 * peak(400))
  m.balance = -100
  assert.ok(peak(400) > 40 * peak(3200))
})

test('Vowel landmarks interpolate the two frequencies and either handle can hold its partner', () => {
  for (const [i, v] of vowels.entries()) {
    const at = vowelAt(i)
    assert.equal(at.cut, v.first)
    assert.ok(Math.abs(at.cut * at.ratio - v.second) < 1e-7)
    if (i === 0) continue
    const previous = vowels[i - 1]
    const middle = vowelAt(i - 0.5)
    assert.ok(Math.abs(middle.cut * middle.ratio - Math.sqrt(previous.second * v.second)) < 1e-7)
  }

  const s = new Session(library.get('flume').open().patch)
  const m = s.p.parts[0].fx[0]
  const [cut, ratio] = ['cut', 'ratio'].map((k) => s.param(m, k))
  const first = moveFormant(cut, ratio, false)
  const second = moveFormant(cut, ratio, true)
  for (const dx of [-1, -0.05, 0.09, 1]) {
    const a = first(dx),
      b = second(dx)
    assert.ok(Math.abs(a.cut * a.ratio - m.cut * m.ratio) < 1e-7)
    assert.ok(a.ratio >= ratio.min && a.ratio <= ratio.max)
    assert.equal(b.cut, m.cut)
    assert.ok(b.ratio >= ratio.min && b.ratio <= ratio.max)
  }
})

test('Vowel tuning accepts Hz, ratios and octaves of modulation, and survives a mode change', () => {
  const s = new Session(library.get('flume').open().patch)
  const m = s.p.parts[0].fx[0]
  assert.equal(m.ratio, 1.76)
  assert.equal(m.balance, 0)
  const ratio = s.param(m, 'ratio')
  assert.equal(ratio.parse('3:2'), 1.5)
  assert.equal(ratio.parse('2.4×'), 2.4)
  assert.equal(ratio.parse('1340 Hz'), 1340 / m.cut)
  assert.equal(math.modulate(m.kind, 'ratio', 1.5, 12), 3)
  s.begin('Shape vowel', m)
  s.update(m, 'cut', 600)
  s.update(m, 'ratio', ratio.parse('1560 Hz'))
  s.finish()
  assert.equal(m.ratio, 2.6)
  s.undo()
  assert.equal(s.p.parts[0].fx[0].ratio, 1.76)
  s.undo(true)
  const fx = s.p.parts[0].fx[0]
  route(s.p, 'velocity', fx, 'ratio', -12)
  s.refresh()
  s.update(fx, 'type', 0)
  assert.equal(available(s, fx, 'ratio'), false)
  const saved = media.open(media.pack(s.p)).patch
  assert.deepEqual(saved, s.p)
  s.update(fx, 'type', vowelType)
  assert.ok(available(s, fx, 'ratio'))
  assert.equal(fx.ratio, 2.6)
})
