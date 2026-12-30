'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { fields } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const {
  addPart,
  addMod,
  addPad,
  addEvent,
  route,
  insert
} = require('../../src/editor/model/compose.js')
const {
  noteLane,
  performanceLanes,
  defaultLane,
  strikeKey
} = require('../../src/editor/model/pattern_lane.js')
const { Session } = require('../../src/editor/model/session.js')
const { media } = require('../../src/editor/model/material.js')
const { editor, soundingPitch } = require('../../src/editor/workspace/context.js')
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

test('a drum hit stores just its interval, even after typing a note name', () => {
  const p = build('Notes', 'Drum')
  const d = addPad(p, 'Bell', 36)
  d.note = 60
  addPart(p, 'osc', 'Ring', d.id)
  const e = addEvent(p, 0, { pad: d.id, key: d.key })
  const saved = media.pack(p)
  assert.ok(!Object.hasOwn(saved.seq.events[0], 'pitch'))
  const s = new Session(media.open(saved).patch)
  const lanes = performanceLanes(s.p)
  assert.deepEqual(
    lanes.map((m) => m.id),
    ['velocity', 'pitch']
  )
  assert.equal(defaultLane(s.p, d.id, lanes).id, 'velocity')
  const hit = () => s.byId.get(e.id)
  const pad = () => s.byId.get(d.id)
  const pitch = s.param(hit(), 'pitch')
  assert.equal(pitch.value, 0)
  assert.equal(pitch.parse('A#3'), -2)
  assert.equal(pitch.parse('−2 st'), -2)
  pitch.set(pitch.parse('B♭3'))
  assert.equal(defaultLane(s.p, d.id, lanes).id, 'pitch')
  assert.equal(strikeKey(pad(), hit()), 58)
  const root = s.param(pad(), 'note')
  root.set(root.parse('D4'))
  assert.equal(root.format(), 'D4')
  assert.equal(root.format(61.25), 'C#4 +25 ct')
  assert.equal(pitch.parse('C4'), -2)
  assert.equal(hit().key, 36)
  assert.equal(strikeKey(pad(), hit()), 60)
  assert.equal(media.open(media.pack(s.p)).patch.seq.events[0].pitch, -2)
  s.undo()
  assert.equal(strikeKey(pad(), hit()), 58)
  s.undo()
  assert.equal(hit().pitch, 0)
  s.undo(true)
  assert.equal(hit().pitch, -2)
  const voice = line()
  assert.ok(!performanceLanes(voice.p).some((m) => m.id === 'pitch'))
  voice.note.pitch = 1
  assert.throws(() => media.pack(voice.p))
})

test('the displayed drum note stays within the limits of the played key', () => {
  assert.equal(strikeKey({ note: 12 }, { pitch: -24 }), 0)
  assert.equal(strikeKey({ note: 108 }, { pitch: 24 }), 127)
})

test('idle previews follow the pad root and tuning until a played pitch takes over', (t) => {
  const previous = editor.current
  t.after(() => (editor.current = previous))
  const p = build('Preview', 'Drum')
  const d = addPad(p, 'Bass', 41)
  d.note = 29
  p.main.tune = 2
  const b = addPart(p, 'osc', 'Root', d.id, {}, { pitch: 0.5 })
  const s = new Session(p)
  editor.current = { s }
  const pitch = (info) => soundingPitch(s.byId.get(b.id), info)
  assert.equal(pitch(), 31.5)
  s.param(s.byId.get(d.id), 'note').set(36)
  assert.equal(pitch(), 38.5)
  assert.equal(pitch({ timing: { [b.id]: { pitch: 40.25 } } }), 40.25)

  const voice = line()
  editor.current = { s: new Session(voice.p) }
  assert.equal(soundingPitch(editor.session.group[0]), 60)
})

test('one pad route moves every layer and reports its depth in the playing voice', () => {
  const p = build('Notes', 'Drum')
  const d = addPad(p, 'Wood', 42)
  d.note = 60
  const ring = addPart(p, 'osc', 'Ring', d.id)
  const over = addPart(p, 'osc', 'Overtone', d.id, {}, { pitch: 12 })
  const lift = addMod(p, 'macro', 'Lift', { value: 0 })
  const link = route(p, lift, d, 'note', 7)
  const e = addEvent(p, 0, { pad: d.id, key: d.key, pitch: -2, holds: { [lift.id]: 0.5 } })
  const sound = host(media.open(media.pack(p)).patch)
  sound.on(d.key, 'a', 103, { preview: e.id, pad: d.id })
  sound.run(12)
  const at = sound.info()
  assert.equal(at.controls[d.id][fields.pad.indexOf('note')], 63.5)
  assert.equal(at.timing[ring.id].pitch, 61.5)
  assert.equal(at.timing[over.id].pitch, 73.5)
  sound.change(e, 'pitch', 3)
  sound.change(link, 'amount', 4)
  sound.run(8)
  assert.equal(sound.info().pitch, 60)
  sound.on(d.key, 'b', 89, { preview: e.id, pad: d.id, alt: true })
  sound.run(12)
  assert.equal(sound.info().pitch, 65)
  sound.on(d.key, 'c')
  sound.run(12)
  assert.equal(sound.info().pitch, 60)
})
