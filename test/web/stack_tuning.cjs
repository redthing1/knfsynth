'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
require('./setup.cjs')
const { oscillators, stackTunes } = require('../../src/knf/patch/catalog.js')
const { adjustment } = require('../../src/editor/fabric/adjustment.js')
const { offered, oscillatorUse } = require('../../src/editor/model/assignment.js')
const { addPart, addPad, route, addMod } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { media } = require('../../src/editor/model/material.js')
const { pagesFor, pageForField } = require('../../src/editor/model/pages.js')
const { Session } = require('../../src/editor/model/session.js')
const { stackOrder, inStack, clearTuning, tunedVoice } = require('../../src/editor/model/stack.js')
const { addTone } = require('../../src/editor/model/transfer.js')

function stack(n = 5) {
  const patch = build('Stack')
  addPart(patch, 'osc', 'Source', '', { unison: n })
  const s = new Session(patch)
  return { s, m: s.p.parts[0].sources[0] }
}

test('interval columns grow outwards on their own stereo side and every destination opens Unison', () => {
  const { s, m } = stack(1)
  const keys = () => offered(s, m).filter((k) => stackTunes.includes(k))
  assert.deepEqual(keys(), [])
  assert.deepEqual(stackOrder(2), ['stackTune2', 'stackTune1'])
  assert.deepEqual(stackOrder(5), ['stackTune3', 'stackTune2', null, 'stackTune1', 'stackTune4'])
  for (let n = 2; n <= stackTunes.length; n++) {
    s.update(m, 'unison', n)
    const layout = pagesFor(m)
    const voices = keys()
    assert.equal(voices.length, n - (n % 2))
    for (const key of voices) {
      assert.ok(stackOrder(n).includes(key))
      assert.equal(layout.pages[pageForField(layout, 0, key)].id, 'unison')
    }
  }
})

test('headphones follow a physical slot and stop when it leaves the stack', () => {
  assert.equal(inStack(1, 0), false)
  assert.equal(inStack(3, 0), true)
  assert.equal(inStack(4, 0), false)
  assert.equal(inStack(5, 4), true)
  assert.equal(inStack(6, 4), true)
  assert.equal(inStack(3, 4), false)
  assert.equal(inStack(16, 16), true)
  assert.equal(inStack(16, 17), false)
})

test('intervals follow rail travel, fine adjustments, exact ratios and cents', () => {
  const { s, m } = stack()
  const pitch = s.param(m, 'stackTune1')
  const drag = adjustment(pitch, 96)
  drag(24)
  assert.equal(pitch.value, 12)
  drag(-24)
  assert.equal(pitch.value, 0)
  drag(-7, true)
  assert.equal(pitch.value, -0.35)
  assert.equal(pitch.parse('-31 ct'), -0.31)
  assert.equal(pitch.parse('5.25 st'), 5.25)
  assert.equal(pitch.parse('3:2'), 12 * Math.log2(1.5))
  assert.equal(pitch.parse('1/2'), -12)
  for (const bad of ['2:0', '0:1', '-1:5', '3:']) assert.ok(Number.isNaN(pitch.parse(bad)))
  assert.equal(s.param(m, 'ratio').parse('3:2'), 1.5)
  assert.ok(Number.isNaN(s.param(m, 'pitch').parse('3:2')))
})

test('changing count parks a voice and its routes, swapping engines keeps them, copying tone starts clear', () => {
  const { s, m } = stack()
  const { p } = s
  const bend = addMod(p, 'macro', 'Pull')
  route(p, bend, m, 'stackTune4', -3)
  s.refresh()
  assert.equal(tunedVoice(s, m), 'stackTune4')
  s.update(m, 'stackTune4', 7)
  s.update(m, 'unison', 3)
  assert.equal(tunedVoice(s, m), undefined)
  assert.ok(oscillatorUse(s, m, 'stackTune4').idle)
  assert.ok(!offered(s, m).includes('stackTune4'))
  for (const kind of [...oscillators.slice(1), 'noise', 'osc']) s.swapModule(s.byId.get(m.id), kind)
  const live = s.byId.get(m.id)
  s.update(live, 'unison', 4)
  assert.equal(live.stackTune4, 7)
  assert.equal(tunedVoice(s, live), 'stackTune4')
  assert.equal(p.links[0].key, 'stackTune4')
  const tone = addTone(p, p.parts[0], live, 'both')
  assert.equal(tone.stackTune4, 0)
  assert.equal(p.links.length, 1)
  assert.deepEqual(media.open(media.pack(p)).patch, p)
})

test('one undo recovers both active and parked intervals after a reset', () => {
  const { s, m } = stack(2)
  s.update(m, 'stackTune2', -5.75)
  s.update(m, 'stackTune12', 12)
  const before = s.state.past.length
  clearTuning(s, m)
  assert.equal(s.state.past.length, before + 1)
  assert.equal(m.stackTune2, 0)
  assert.equal(m.stackTune12, 0)
  s.undo()
  const recovered = s.byId.get(m.id)
  assert.equal(recovered.stackTune2, -5.75)
  assert.equal(recovered.stackTune12, 12)
  assert.equal(recovered.unison, 2)
})

test('portable sounds omit unused intervals while keeping explicit zeroes in a stroke and both sides', () => {
  const p = build('Pads', 'Drum')
  const pad = addPad(p, 'Bow', 42)
  addPart(p, 'wave', 'Bow', pad.id, { unison: 3, stackTune1: 7 })
  const s = new Session(p)
  s.select(pad.id, 'B')
  const source = s.p.parts[0].sources[0]
  s.update(source, 'stackTune1', 0)
  const file = media.comparison(s)
  const saved = file.sides[0]
  assert.equal(saved.local[pad.id + 'B'][source.id + '.stackTune1'], 0)
  for (const side of file.sides) {
    assert.equal(side.parts[0].sources[0].stackTune1, 7)
    assert.ok(!Object.hasOwn(side.parts[0].sources[0], 'stackTune2'))
  }
  const { patch, other } = media.open(file)
  assert.deepEqual(patch, s.p)
  assert.deepEqual(other, s.other)
})
