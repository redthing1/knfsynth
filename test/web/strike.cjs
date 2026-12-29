'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { fields } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addMod, addEvent, route, insert } = require('../../src/editor/model/compose.js')
const { noteLane } = require('../../src/editor/model/pattern_lane.js')
const { media } = require('../../src/editor/model/material.js')
const { host } = require('./support/host.cjs')

function line() {
  const p = build('Lift')
  const b = addPart(p)
  const lift = addMod(p, 'macro', 'Leap', { value: 25 })
  const env = addMod(p, 'env', 'Rise', { a: 0.2, d: 30, s: 100 })
  route(p, env, b.amp, 'pitch', 12, lift)
  const note = addEvent(p, 0, { key: 60, hold: 6, holds: { [lift.id]: 1 } })
  return { p, b, lift, env, note }
}

test('a held macro applies to just the struck note, even through a Via input', () => {
  const { p, b, lift, note } = line()
  p.seq.bpm = 120
  addEvent(p, 1, { key: 62, hold: 6, holds: { [lift.id]: 0 } })
  addEvent(p, 2, { key: 64, hold: 6 })
  const sound = host(media.open(media.pack(p)).patch)
  const pitch = () => sound.info().controls[b.amp.id][fields.amp.indexOf('pitch')]
  sound.post({ type: 'loop', play: true })
  sound.run(44)
  assert.equal(pitch(), 12)
  sound.change(note, 'holds', { [lift.id]: 0.5 })
  sound.change(lift, 'value', 75)
  sound.run(20)
  assert.equal(pitch(), 12)
  assert.equal(sound.info().locks[lift.id], 1)
  sound.run(90)
  assert.equal(pitch(), 0)
  assert.equal(sound.info().locks[lift.id], 0)
  assert.equal(sound.info().count, 2)
  sound.run(124)
  assert.equal(pitch(), 9)
  assert.equal(sound.info().locks[lift.id], undefined)
  sound.on(67, 'live')
  sound.run(10)
  assert.equal(pitch(), 9)
  sound.on(60, 'next', 104, { preview: note.id })
  sound.run(10)
  assert.equal(pitch(), 6)
})

test('the note keeps its macro through a graph change and deletion of the step', () => {
  const { p, lift, note } = line()
  const sound = host(p)
  sound.on(note.key, 'held', note.v, { preview: note.id })
  sound.run(11)
  p.mods.reverse()
  p.seq.events = []
  sound.post({ type: 'program', patch: p, restart: false })
  sound.run(28)
  assert.equal(sound.info().x[lift.id], 1)
  assert.equal(sound.info().locks[lift.id], 1)
  sound.on(65, 'next')
  sound.run(12)
  assert.equal(sound.info().x[lift.id], 0.25)
})

test('a held amount feeds the last-note return until an unlocked note arrives', () => {
  const { p, b, lift, note } = line()
  Object.assign(b.amp, { a: 0.1, d: 12, s: 0, r: 12 })
  note.hold = 0.1
  const delay = insert(p, null, 'echo')
  route(p, lift, delay, 'level', -12)
  const sound = host(p)
  const echo = () => sound.info().controls[delay.id][fields.echo.indexOf('level')]
  sound.on(60, 'tap', 85, { preview: note.id })
  sound.run(80)
  assert.equal(sound.info().count, 0)
  assert.equal(echo(), delay.level - 12)
  sound.change(lift, 'value', 50)
  sound.run(14)
  assert.equal(echo(), delay.level - 12)
  sound.on(60, 'free')
  sound.run(5)
  assert.equal(echo(), delay.level - 6)
})

test('macro holds are unipolar and LFO holds stay bipolar', () => {
  const { p, lift, env, note } = line()
  const lfo = addMod(p, 'lfo', 'Cycle', { clock: 2 })
  for (const holds of [{ [lift.id]: -0.01 }, { [lift.id]: 1.01 }, { [env.id]: 0.75 }]) {
    note.holds = holds
    assert.throws(() => media.pack(p))
  }
  note.holds = { [lfo.id]: -0.7, [lift.id]: 0.2 }
  const sound = host(p)
  sound.on(60, 'hit', 90, { preview: note.id })
  sound.run(5)
  assert.equal(sound.info().x[lfo.id], -0.7)
  assert.equal(sound.info().x[lift.id], 0.2)
})

test('highest and lowest notes follow strummed chords across different pitches', () => {
  const upper = { step: 0, key: 65, offset: 19 }
  const lower = { step: 0, key: 57, offset: -12 }
  const middle = { step: 0, key: 61, offset: 16 }
  const solo = { step: 3, key: 60 }
  const next = { step: 7, key: 62 }
  const last = { step: 7, key: 55 }
  const events = [middle, upper, lower, solo, last, next]
  assert.deepEqual(noteLane(events, 'high'), [upper, solo, next])
  assert.deepEqual(noteLane(events, 'low'), [lower, solo, last])
  assert.deepEqual(noteLane(events, 'pitch', 57), [lower])
  assert.equal(noteLane(events, 'all'), events)
})
