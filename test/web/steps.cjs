'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { fields } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addMod, route, processResponse } = require('../../src/editor/model/compose.js')
const { play } = require('./support/stereo.cjs')

function keys(input) {
  const p = build('Steps')
  const [osc] = addPart(p).sources
  const change = route(p, input, osc, 'pitch', 12)
  const row = processResponse(p, change, 'steps')
  const pitch = (info) => info.controls[osc.id][fields.osc.indexOf('pitch')]
  return { p, osc, row, change, pitch }
}

test('pressure picks a step in either direction and each held finger has a position', () => {
  const { p, row, pitch } = keys('pressure')
  Object.assign(row, { slots: 4, offset1: 0, offset2: 75, offset3: 25, offset4: 100 })
  const run = play(p)
  const { post } = run(128)
  const finger = (id, value) => post({ type: 'keyPressure', id, value })
  function check(index, held, note) {
    const info = run(128).info()
    assert.equal(info.steps[row.id], index)
    assert.equal(info.heldSteps[row.id], held)
    assert.equal(pitch(info), note)
  }

  check(0, 1, 0)
  finger('hit', 0.25)
  check(1, 2, 9)
  post({ type: 'on', id: 'two', key: 64, v: 105 })
  finger('two', 1)
  check(3, 10, 12)
  finger('two', 0.5)
  check(2, 6, 3)
  finger('hit', 0.64)
  check(2, 4, 3)
  finger('two', 0.249)
  check(0, 5, 0)
})

test('a stepped rise follows each delayed part from its own attack', () => {
  const { p, osc, row } = keys('wheel')
  const later = addPart(p, 'osc', 'Late', '', {}, { wait: 64 })
  const attack = addMod(p, 'env', 'Rise', { clock: 1, a: 40, d: 50, s: 100 })
  p.links.find((l) => l.to === row.id).from = attack.id
  route(p, row, later.sources[0], 'pitch', 12)
  const run = play(p)
  const pitch = (info, source) => info.controls[source.id][fields.osc.indexOf('pitch')]
  const first = run(3200).info()
  assert.equal(pitch(first, osc), 12)
  assert.equal(pitch(first, later.sources[0]), 0)
  assert.equal(pitch(run(2304).info(), later.sources[0]), 12)
})
