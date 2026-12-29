'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addMod, addPart, insert, route } = require('../../src/editor/model/compose.js')
const { routeMotion } = require('../../src/editor/model/route_motion.js')
const { Session } = require('../../src/editor/model/session.js')

test('a shared gesture can land at a new pitch without retuning the filter', () => {
  const p = build('Slide')
  const part = addPart(p)
  const filter = insert(p, part, 'filter', { cut: 340 })
  const bend = addMod(p, 'contour', 'Bend', { mode: 0, lift: 1 })
  bend.line.held = [
    { at: 0, level: 0 },
    { at: 0.31, level: 0.68, bend: 21 },
    { at: 1, level: 1, bend: -19 }
  ]
  bend.line.loop = 0
  const pitch = route(p, bend, part.amp, 'pitch', -12)
  const cut = route(p, bend, filter, 'cut', 24)
  const s = new Session(p)
  const move = routeMotion(s, pitch, bend)
  assert.equal(move.gate, 1)
  assert.equal(move.samples[0].main, 0)
  assert.equal(move.samples.at(-1).main, -12)
  assert.equal(move.peak.x, 1)
  assert.equal(move.samples.find((point) => point.x === 0.31).main, -12 * 0.68)
  s.update(pitch, 'amount', move.depth(-7))
  assert.equal(routeMotion(s, pitch, bend).low, -7)
  const sweep = routeMotion(s, cut, bend)
  assert.equal(sweep.edge(sweep.amount), 1360)
  assert.equal(sweep.depth(680), 12)
  s.undo()
  assert.equal(s.p.links[0].amount, -12)
})

test('the motion plot resolves a shallow vibrato and still has a scale at zero', () => {
  const p = build('Vibrato')
  const part = addPart(p)
  const source = addMod(p, 'lfo')
  const link = route(p, source, part.amp, 'pitch')
  const s = new Session(p)
  const motion = () => routeMotion(s, link, source)
  const { low, high, span } = motion()
  assert.ok(high - low > span / 2)
  s.update(link, 'amount', 0)
  assert.ok(motion().span > 0)
})

test('depth and via show the contribution of the same route from either end', () => {
  const p = build('Press')
  const part = addPart(p)
  const lfo = addMod(p, 'lfo')
  const env = addMod(p, 'env')
  const link = route(p, lfo, part.amp, 'pitch', -8, env, { viaAmount: 30, curve: -17 })
  const s = new Session(p)
  for (const source of [lfo, env]) {
    const move = routeMotion(s, link, source)
    assert.equal(move.key, source === lfo ? 'amount' : 'viaAmount')
    assert.ok(move.secondary)
    const expected = (x, y) => -8 * math.response(link, x, y, true)
    for (const { level, main, other } of move.samples) {
      const top = source === lfo ? expected(level, 1) : expected(1, level)
      const base = source === lfo ? expected(level, 0) : expected(-1, level)
      assert.ok(Math.abs(main - top) < 1e-7)
      assert.ok(Math.abs(other - base) < 1e-7)
    }
    assert.ok(Math.abs(move.depth(move.edge(move.amount)) - move.amount) < 1e-8)
  }
})
