'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
require('./setup.cjs')
const { fields } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert, addPad, route } = require('../../src/editor/model/compose.js')
const { Session } = require('../../src/editor/model/session.js')
const { controlTrace } = require('../../src/editor/model/control_trace.js')

test('a held cursor reads the played stroke even while new readings replace the live trace', () => {
  const p = build('Rim', 'Drum')
  const pad = addPad(p, 'Rim', 48)
  const part = addPart(p, 'osc', 'Hit', pad.id)
  const target = insert(p, part, 'filter', { cut: 400 })
  const link = route(p, 'pressure', target, 'cut', 12)
  const scope = pad.id + 'B'
  p.local[scope] = { [target.id + '.cut']: 600 }
  const s = new Session(p)
  s.select(pad.id, 'B')
  const trace = controlTrace(s, target, 'cut', [link], 1)
  const scale = trace.scale()
  assert.equal(scale(600), 0)
  assert.equal(scale(1200), 1)

  function reading(seconds, amount) {
    const input = []
    input[fields.filter.indexOf('cut')] = 600 * 2 ** (amount / 12)
    return {
      seconds,
      scope,
      controls: { [target.id]: input },
      contributions: { [link.id]: amount }
    }
  }
  assert.equal(trace.at(0.2), undefined)
  assert.ok(trace.add(reading(1, 12)))
  assert.ok(trace.add(reading(1.25, 0)))
  assert.equal(trace.add(reading(1.25, 0)), false)
  const held = trace.frames.slice()
  assert.equal(trace.at(0.8).actual, 1200)
  assert.equal(trace.at(0.9).actual, 600)
  assert.equal(trace.add({ ...reading(1.5, 5), scope: pad.id + 'A' }), true)
  assert.equal(trace.playing, false)
  assert.equal(trace.at(1).actual, 600)
  trace.add(reading(2.5, 4))
  assert.equal(trace.frames.length, 1)
  assert.deepEqual(trace.at(-1, held), {
    time: 1,
    actual: 1200,
    base: 600,
    amounts: [12],
    separated: true
  })
  assert.deepEqual(trace.at(3).amounts, [4])
  trace.add(reading(0.2, 8))
  assert.equal(trace.frames.length, 1)
  assert.equal(trace.playing, true)
})
