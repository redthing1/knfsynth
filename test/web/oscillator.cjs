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
  p.echo.on = 0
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
