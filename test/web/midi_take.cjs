'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, engine } = require('./setup.cjs')
const { takeFor } = require('../../src/editor/model/midi_take.js')
const { Session } = require('../../src/editor/model/session.js')
const { fileAccess } = require('../../src/host/files.js')
const { midiFile } = require('../../src/host/midi_file.js')
const { repeatOrder } = require('../../src/knf/patch/catalog.js')

function decode(bytes) {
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
  while (at < file.length - 4) {
    let value = 0
    do {
      value = 128 * value + (file.readUInt8(at) & 127)
    } while (file[at++] >= 128)
    tick += value
    notes.push([tick / division, file[at++], file[at++], file[at++]])
  }
  assert.deepEqual([...file.subarray(at)], [0, 255, 47, 0])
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
