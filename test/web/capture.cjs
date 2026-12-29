'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { play } = require('./support/stereo.cjs')
const { cutTake, takePart } = require('../../src/editor/model/capture.js')
const { media } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')

test('Audio capture trims only the outside silence and opens Grains on sound', () => {
  const rate = 48000
  const samples = new Float32Array(rate)
  assert.throws(() => cutTake({ samples, rate }), /No sound/)
  samples[300] = 0.04
  for (let i = 36000; i < 38100; i++) samples[i] = 0.6 * Math.sin((i - 36000) * 0.07)
  const take = cutTake({ samples, rate }, 'Held', 48)
  assert.deepEqual(take.samples, samples.slice(252, 38148))
  const s = new Session(library.get('init').open().patch)
  const capture = (grains) => s.edit('Layer', () => takePart(s, take, grains)).sources[0]
  const scan = capture(true)
  const single = capture(false)
  assert.equal(scan.root, 48)
  assert.equal(single.clock, 0)
  assert.equal(scan.clock, 3)
  assert.ok(scan.seek > 93 && scan.seek < 100)
  const file = media.pack(s.p)
  assert.equal(file.recordings.length, 1)
  assert.equal(single.asset.id, scan.asset.id)
  const heard = play(media.open(file).patch, scan)(9600).samples
  assert.ok(heard.some((x) => Math.abs(x) > 0.05))
  s.undo()
  s.undo()
  assert.equal(media.pack(s.p).recordings, undefined)
})

test('Printing a drum stroke shares the recording and leaves the other stroke alone', () => {
  const s = new Session(library.get('metro').open().patch)
  s.select(s.pad, 'B')
  const samples = new Float32Array(12000).fill(0.2)
  const take = cutTake({ samples, rate: 48000 }, 'Brush', 39)
  const b = s.edit('Layer', () => s.localize(takePart(s, take, false), s.pad))
  assert.equal(b.amp.length, 250)
  assert.equal(b.sources[0].track, 0)
  assert.equal(s.val(b, 'on'), 1)
  s.select(s.pad, 'A')
  assert.equal(s.val(b, 'on'), 0)
})
