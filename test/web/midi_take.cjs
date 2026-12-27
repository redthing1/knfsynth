'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, engine } = require('./setup.cjs')
const { MidiTake, takeFor } = require('../../src/editor/model/midi_take.js')
const { Session } = require('../../src/editor/model/session.js')
const { fileAccess } = require('../../src/host/files.js')
const { midiFile } = require('../../src/host/midi_file.js')
const { repeatOrder } = require('../../src/knf/patch/catalog.js')

function decode(bytes, duration) {
  const file = Buffer.from(bytes)
  assert.equal(file.toString('ascii', 0, 4), 'MThd')
  assert.equal(file.readUInt32BE(4), 6)
  assert.equal(file.readUInt16BE(8), 0)
  assert.equal(file.readUInt16BE(10), 1)
  const division = file.readUInt16BE(12)
  assert.equal(file.toString('ascii', 14, 18), 'MTrk')
  assert.equal(file.readUInt32BE(18), file.length - 22)

  let at = 22,
    tick = 0
  const notes = []
  while (at < file.length) {
    let value = 0
    do {
      value = 128 * value + (file.readUInt8(at) & 127)
    } while (file[at++] >= 128)
    tick += value
    if (file[at] === 255) break
    notes.push([tick / division, file[at++], file[at++], file[at++]])
  }
  assert.deepEqual([...file.subarray(at)], [255, 47, 0])
  if (duration != null) assert.equal(tick / division, duration)
  return notes
}

test('a printed chord retains beat timing over a change in tempo and a tie', () => {
  const patch = library.get('relay').open().patch
  const m = patch.mods.find((m) => m.kind === 'repeat')
  const session = new Session(patch)
  const take = takeFor(session, m)
  take.channel = 3
  const player = engine(48000, (event) => {
    if (event.rule === m.id) take.hear(event)
  })
  const run = (count) => player.render(new Float32Array(count), new Float32Array(count))

  patch.seq.bpm = 120
  m.order = repeatOrder.chord
  m.swing = 0
  m.grid[0].accent = 100
  m.grid[1].action = 'tie'
  m.grid[1].gate = 50
  player.message({ type: 'program', patch, restart: true })
  take.begin()
  run(12000)
  for (const k of [36, 43]) player.message({ type: 'on', key: k, id: 'k' + k, v: 97 })
  run(3000)
  player.message({ type: 'off', id: 'k36' })
  run(4500)
  player.message({ type: 'transport', bpm: 60, beat: 0.8125, playing: true })
  take.finish()
  assert.ok(take.closing)
  run(12000)
  assert.equal(take.recording, false)
  assert.deepEqual(decode(take.file()), [
    [0, 0x92, 36, 97],
    [0, 0x92, 43, 97],
    [0.125, 0x82, 36, 0],
    [0.375, 0x82, 43, 0]
  ])

  const saved = []
  fileAccess((...item) => saved.push(item)).saveMidi(take.file(), 'Wire/Contact')
  assert.deepEqual(saved, [['KNF Wire_Contact.mid', take.file(), 'audio/midi']])
})

test('a roll prints pad keys, remembers a risky stroke and protects the previous take', () => {
  const patch = library.get('ghosts').open().patch
  const m = patch.mods.find((m) => m.kind === 'repeat')
  const s = new Session(patch)
  const take = takeFor(s, m)
  const pad = patch.pads.at(-1)
  const hit = (gate, beat) => ({
    type: 'generated',
    gate,
    beat,
    key: pad.note,
    root: pad.note,
    alt: false,
    pad: pad.id,
    v: 89
  })
  const end = (gate, beat) => ({ type: 'ended', gate, beat })
  take.begin()
  take.hear(hit(1, 1), pad)
  take.hear(end(1, 1.25))
  take.hear({ ...hit(2, 1.25), key: pad.note + 1 }, pad)
  take.finish()
  take.hear(hit(3, 1.26), pad)
  take.hear(end(2, 1.5))
  const file = take.file()
  assert.deepEqual(decode(file), [
    [0, 0x91, 32, 89],
    [0.25, 0x81, 32, 0],
    [0.25, 0x91, 32, 89],
    [0.5, 0x81, 32, 0]
  ])
  assert.deepEqual(
    take.clip.map((n) => n.changed),
    [false, true]
  )

  take.begin()
  take.hear(hit(3, 2), pad)
  s.compare(1)
  assert.equal(takeFor(s, m).count, 0)
  s.compare(0)
  assert.deepEqual(takeFor(s, m).file(), file)
  assert.equal(s.state.past.length, 0)
  take.begin()
  take.hear(hit(4, 10), pad)
  assert.match(take.hear(end(4, 0)), /reset/)
  assert.deepEqual(take.file(), file)
})

test('export checks overlapping keys and preserves long gaps and the last channel', () => {
  const a = { key: 42, velocity: 81, start: 0, end: 1 }
  const b = { key: 42, velocity: 68, start: 0.5, end: 0.875 }
  assert.throws(() => midiFile([a, b], 1), /overlap/)
  assert.throws(() => midiFile([a], 17), /channel/)
  assert.throws(() => midiFile([], 1), /phrase/)
  assert.deepEqual(decode(midiFile([a, { ...b, start: 299, end: 299 }], 16)), [
    [0, 0x9f, 42, 81],
    [1, 0x8f, 42, 0],
    [299, 0x9f, 42, 68],
    [299 + 1 / 24000, 0x8f, 42, 0]
  ])
})

test('a complete cycle keeps the leading rest, swung chord and silence before the wrap', () => {
  const patch = library.get('relay').open().patch
  patch.seq.bpm = 120
  const m = patch.mods.find((m) => m.kind === 'repeat')
  Object.assign(m, { length: 4, division: 2, swing: 20, order: repeatOrder.chord, clock: 0 })
  for (const [i, action] of ['rest', 'hit', 'tie', 'rest'].entries()) {
    Object.assign(m.grid[i], { action, pitch: 0, accent: 100, gate: 50 })
  }

  const take = new MidiTake(2)
  const player = engine(48000, (event) => {
    if (event.rule === m.id) take.hear(event)
  })
  player.message({ type: 'program', patch, restart: true })
  for (const key of [45, 52]) player.message({ type: 'on', key, id: 'k' + key, v: 90 })
  const run = (n) => player.render(new Float32Array(n), new Float32Array(n))
  run(23999)
  assert.equal(take.lastCycle, null)
  run(500)
  assert.equal(take.recording, false)
  assert.equal(take.clip.length, 0)
  assert.deepEqual(decode(take.file(take.lastCycle), 1), [
    [0.3, 0x91, 45, 90],
    [0.3, 0x91, 52, 90],
    [0.65, 0x81, 45, 0],
    [0.65, 0x81, 52, 0]
  ])
})

test('a tie across the boundary can finish in the next cycle and in a manual take', () => {
  const take = new MidiTake(4)
  const boundary = (beat, seals, opens = true) => take.hear({ type: 'cycle', beat, seals, opens })
  const hit = (gate, beat) => take.hear({ type: 'generated', key: 55, v: 85, beat, gate })
  const end = (gate, beat) => take.hear({ type: 'ended', gate, beat })

  boundary(9, false)
  take.begin()
  hit(1, 9.75)
  boundary(10, true)
  assert.equal(take.lastCycle, null)
  end(1, 10.25)
  const first = take.lastCycle
  assert.deepEqual(decode(take.file(first), 1.25), [
    [0.75, 0x93, 55, 85],
    [1.25, 0x83, 55, 0]
  ])

  hit(2, 10.75)
  end(2, 11)
  boundary(11, true)
  assert.notEqual(take.lastCycle, first)
  take.finish()
  assert.deepEqual(decode(take.file()), [
    [0, 0x93, 55, 85],
    [0.5, 0x83, 55, 0],
    [1, 0x93, 55, 85],
    [1.25, 0x83, 55, 0]
  ])
  assert.deepEqual(decode(take.file(take.lastCycle), 1), [
    [0.75, 0x93, 55, 85],
    [1, 0x83, 55, 0]
  ])
  assert.equal(first.notes[0].end, 1.25)
})

test('a partial cycle, interruption or stopped clock leaves both completed takes alone', () => {
  const take = new MidiTake(2)
  const boundary = { type: 'cycle', beat: 0, opens: true, seals: false }
  const pad = { key: 34, altMax: 65 }
  const hit = { type: 'generated', pad: 'n1', key: 49, root: 48, gate: 8, v: 70, beat: 0 }
  take.begin()
  take.hear(boundary)
  take.hear(hit, pad)
  take.hear({ type: 'ended', gate: 8, beat: 0.1 })
  take.hear({ ...boundary, seals: true, beat: 0.25 })
  take.finish()
  const { clip, lastCycle } = take
  assert.equal(lastCycle.notes[0].changed, true)
  assert.equal(lastCycle.notes[0].key, 34)

  take.hear({ ...hit, beat: 0.3 }, pad)
  take.hear({ ...boundary, opens: false, beat: 0.4 })
  take.hear(boundary)
  take.hear(hit, pad)
  take.hear({ ...boundary, beat: 1, seals: true })
  take.interrupt()
  take.hear({ type: 'ended', gate: 8, beat: 1.25 })
  assert.equal(take.lastCycle, lastCycle)
  assert.equal(take.clip, clip)
})
