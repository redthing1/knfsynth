'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { host } = require('./support/host.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addMod, addPad, addPart, route } = require('../../src/editor/model/compose.js')
const { fields, variationModes } = require('../../src/knf/patch/catalog.js')
const { sourceRange } = require('../../src/editor/model/assignment.js')
const { validate } = require('../../src/editor/model/material.js')

const mode = (name) => Object.keys(variationModes).indexOf(name)

function voice(name) {
  const p = build('Touch')
  const b = addPart(p, 'osc', 'Bow', '', {}, { r: 1200 })
  const m = addMod(p, 'variation', 'Change', {
    order: mode(name),
    slots: 4,
    offset1: -50,
    offset2: 25,
    offset3: 0,
    offset4: 75
  })
  route(p, m, b.amp, 'pan', 80)
  return { p, b, m }
}

function read(s, m, amp) {
  s.run(3)
  const info = s.info()
  const step = info.steps[m.id]
  const held = info.heldSteps[m.id]
  if (amp) assert.equal(info.controls[amp.id][fields.amp.indexOf('pan')], 80 * info.x[m.id])
  return [step, held, info.x[m.id]]
}

test('Held keeps a chord in place while a finger moves, even through release tails', () => {
  const { p, b, m } = voice('held')
  const s = host(validate(p))
  const now = () => read(s, m, b.amp)
  s.on(48, 'root')
  assert.deepEqual(now(), [0, 1, -0.5])
  s.on(52, 'third')
  s.on(55, 'fifth')
  assert.deepEqual(now(), [2, 7, 0])
  s.off('third')
  assert.deepEqual(now(), [2, 5, 0])
  s.on(53, 'fourth')
  assert.deepEqual(now(), [1, 7, 0.25])
  assert.equal(s.info().count, 4)

  s.off('root')
  s.off('fourth')
  s.off('fifth')
  s.on(50, 'new')
  assert.deepEqual(now(), [0, 1, -0.5])
})

test('Cycle advances once per fresh attack, keeps its place through legato and reads live edits', () => {
  const { p, m, b } = voice('cycle')
  p.main.mode = 2
  const s = host(p)
  const now = () => read(s, m, b.amp)
  s.on(48, 'low')
  s.on(53, 'high')
  assert.deepEqual(now(), [0, 1, -0.5])
  s.change(m, 'offset1', 50)
  assert.deepEqual(now(), [0, 1, 0.5])
  s.off('high')
  assert.deepEqual(now(), [0, 1, 0.5])
  s.off('low')
  s.run(40)

  for (const i of [1, 2, 3, 0]) {
    s.on()
    assert.equal(now()[0], i)
    s.off()
    s.run(40)
  }
})

test('Key assigns the same value in every octave for twelve steps, independent of glide', () => {
  const { p, m, b } = voice('key')
  Object.assign(p.main, { mode: 2, glide: 850 })
  m.slots = 12
  const s = host(p)
  for (const key of [60, 74, 37, 49, 99]) {
    s.on(key, 'k' + key)
    assert.equal(read(s, m, b.amp)[0], key % 12)
  }
  s.change(m, 'on', 0)
  assert.deepEqual(read(s, m, b.amp), [undefined, undefined, 0])
})

test('Cycle follows the pad through stroke changes, unrelated hits and MIDI key swaps', () => {
  const p = build('Hands', 'Drum')
  const rim = addPad(p, 'Rim', 43)
  const kick = addPad(p, 'Kick', 48)
  for (const pad of p.pads) addPart(p, 'osc', 'Tone', pad.id)
  const m = addMod(p, 'variation', 'Side')
  const s = host(validate(p))
  let serial = 0
  function hit(pad, alt = false) {
    s.on(48, 'key' + serial++, 103, { pad: pad.id, alt })
    return read(s, m)[0]
  }
  assert.deepEqual([hit(rim), hit(kick), hit(rim, true), hit(rim), hit(kick)], [0, 0, 1, 0, 1])
  ;[rim.key, kick.key] = [kick.key, rim.key]
  s.post({ type: 'program', patch: validate(p), restart: false })
  assert.deepEqual([hit(rim), hit(kick)], [1, 0])
})

test('route travel follows just the active steps, including the ends of a sixteen-step row', () => {
  const { m } = voice('held')
  assert.deepEqual(sourceRange(null, m), [-0.5, 0.75])
  m.slots = 2
  assert.deepEqual(sourceRange(null, m), [-0.5, 0.25])
  m.slots = 16
  assert.deepEqual(sourceRange(null, m), [-1, 1])
})
