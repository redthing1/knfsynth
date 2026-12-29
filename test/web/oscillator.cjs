'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play, difference } = require('./support/stereo.cjs')
const { addPart, addMod, route } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { Session } = require('../../src/editor/model/session.js')
const { media } = require('../../src/editor/model/material.js')

function layer(options) {
  const p = build('Motion')
  const b = addPart(p, 'osc', 'Reed', '', { width: 0, ...options })
  return { p, src: b.sources[0] }
}

test('A sweep uses the same continuous shape as a saved wave and warp gesture', () => {
  const { p } = layer({ shape: 2 })
  const saw = play(p)().samples
  const s = new Session(p)
  const src = s.p.parts[0].sources[0]
  s.begin('Shape')
  s.update(src, 'shape', 2.5)
  s.update(src, 'skew', 73)
  s.finish()
  const saved = media.open(s.p).patch
  const reference = play(saved)().samples
  assert.ok(difference(saw, reference) > 0.03)
  assert.equal(s.param(src, 'shape').format(), 'Saw → Pulse 50%')

  s.undo()
  assert.deepEqual(play(s.p)().samples, saw)
  const control = addMod(s.p, 'macro', 'Roll', { value: 50 })
  const reed = s.p.parts[0].sources[0]
  route(s.p, control, reed, 'shape', 1)
  route(s.p, control, reed, 'skew', 46)
  assert.equal(difference(play(s.p)().samples, reference), 0)
})

test('A stack can reset, vary, resume or run through rests across host note ids', () => {
  function attacks(restart, id, unison, rest = 20487) {
    const { p, src } = layer({ restart, unison, shape: 0, phase: 6 })
    const playNote = play(p, src)
    const { samples, post } = playNote(2035)
    post({ type: 'off', id: 'hit' })
    playNote(rest)
    post({ type: 'on', key: 48, v: 109, id })
    return [samples, playNote(2035).samples]
  }
  for (const unison of [1, 4, 7]) {
    const [first, again] = attacks(0, 'new', unison)
    assert.equal(difference(first, again), 0)
    const [fresh, next] = attacks(1, 'other', unison)
    assert.ok(difference(first, fresh) > 0.01)
    assert.ok(difference(fresh, next) > 0.01)
    assert.equal(difference(next, attacks(1, 'hit', unison)[1]), 0)
    const [start, held] = attacks(2, 'new', unison)
    assert.equal(difference(first, start), 0)
    assert.ok(difference(start, held) > 0.01)
    assert.ok(difference(next, held) > 0.01)

    const afterRest = (mode) => attacks(mode, 'new', unison, 20573)[1]
    assert.equal(difference(again, afterRest(0)), 0)
    assert.equal(difference(next, afterRest(1)), 0)
    assert.equal(difference(held, afterRest(2)), 0)

    const [initial, running] = attacks(3, 'new', unison)
    assert.equal(difference(first, initial), 0)
    assert.ok(difference(running, held) > 0.01)
    assert.ok(difference(running, afterRest(3)) > 0.01)
  }
})
