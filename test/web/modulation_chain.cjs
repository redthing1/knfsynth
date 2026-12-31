'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math, renderNote } = require('./setup.cjs')
const { play } = require('./support/stereo.cjs')
const { audioLinks } = require('../../src/knf/patch/catalog.js')
const { build, create } = require('../../src/editor/model/create.js')
const { addPart, addSource, uid } = require('../../src/editor/model/compose.js')
const { addWire } = require('../../src/editor/model/oscillators.js')

test('A processed table drives the heard and drawn carrier while sync follows the clock', () => {
  const patch = build('Carrier')
  const part = addPart(patch, 'osc', '', '', { shape: 0, level: 23 })
  const [carrier] = part.sources
  const driver = addSource(patch, part, 'table', { level: 0, ratio: 3, clock: 3, seek: 36 })
  const wire = addWire(patch, part, driver, carrier, { depth: 31 })
  const drive = create('drive', uid(patch), '', { drive: 24, trim: -12 })
  const filter = create('filter', uid(patch), '', { cut: 1600, q: 39, track: 25 })
  const play = () => {
    const trace = math
      .waveform({ tone: carrier, rate: 48000, inputs: [driver, wire], key: 60 })
      .samples.slice()
    const sound = renderNote(patch, { keys: [60], frames: trace.length })
    return { trace, sound }
  }

  wire.on = 0
  const plain = play()
  wire.on = 1
  for (const [index, { id, clock }] of audioLinks.entries()) {
    wire.link = index
    delete driver.modFx
    const raw = play()
    driver.modFx = [drive, filter]
    drive.on = filter.on = 0
    assert.deepEqual(play(), raw)
    drive.on = filter.on = 1
    const { trace, sound } = play()
    if (clock) {
      assert.deepEqual({ trace, sound }, raw)
      continue
    }
    assert.ok(
      sound.some((v, i) => Math.abs(raw.sound[i] - v) > 0.001),
      id
    )
    // compare at the same gain without dividing by zero crossings.
    assert.ok(
      sound.every((v, i) => Math.abs(v * plain.trace[i] - trace[i] * plain.sound[i]) < 1e-6),
      id
    )
  }
})

test('An unconnected outlet wakes for headphones without widening the tap or extending the note', () => {
  const patch = build('Resonance')
  const part = addPart(patch, 'osc', '', '', { unison: 3, stereo: 100 }, { r: 4 })
  const [source] = part.sources
  const before = play(patch)(1536)
  assert.notDeepEqual(before.samples, before.right)

  const drive = create('drive', uid(patch))
  const ring = create('string', uid(patch), '', { decay: 5600 })
  source.modFx = [drive, ring]
  const asleep = play(patch)(1536)
  assert.deepEqual(asleep.samples, before.samples)
  assert.deepEqual(asleep.right, before.right)
  assert.equal(asleep.info().excursion[drive.id], undefined)

  const listen = play(patch, ring)
  const heard = listen(1536)
  assert.ok(heard.info().excursion[drive.id])
  assert.ok(heard.samples.some((v) => Math.abs(v) > 0.001))
  assert.deepEqual(heard.samples, heard.right)
  heard.post({ type: 'release' })
  assert.ok(
    listen(1024)
      .samples.slice(256)
      .every((v) => v === 0)
  )
})
