'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, renderNote } = require('./setup.cjs')
const { contactPoint } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart } = require('../../src/editor/model/compose.js')
const { Session } = require('../../src/editor/model/session.js')
const { contact } = require('../../src/editor/model/contact.js')
const { recordedContacts } = require('../../src/editor/model/contact_capture.js')
const { media } = require('../../src/editor/model/material.js')
const { takeTrials, replaceMaterial } = require('../../src/editor/model/capture.js')

function play(rows, rate = 48000) {
  const patch = build('Roll', 'Voice')
  const contacts = rows.map(([at, hz, width, level], i) => ({
    ...contact.make(),
    at,
    hz,
    width,
    level,
    seed: i + 1,
    decay: 17,
    rise: 0.33
  }))
  addPart(patch, 'contact', 'Stick', '', { contacts }, { a: 0.1, s: 100 })
  return { samples: renderNote(patch, { rate, keys: [60], frames: rate / 2 }), rate }
}

test('A recording gives one row per strike, with a distinct accent and colour', () => {
  const rows = [
    [0, 345, 0, 90],
    [81, 1680, 1250, 55],
    [223, 2870, 418, 93],
    [397, 775, 0, 50]
  ]
  for (const rate of [22050, 44100, 48000, 96000]) {
    const points = recordedContacts(play(rows, rate))
    assert.equal(points.length, rows.length)
    for (const [i, p] of points.entries()) {
      assert.ok(Math.abs(p.at - rows[i][0]) < 1.5)
      assert.ok(Math.abs(p.hz / rows[i][1] - 1) < 0.12)
      assert.ok(p.rise < 3 && p.decay > 8 && p.decay < 23)
    }
    const [a, b, c, d] = points
    assert.ok(a.level > b.level && c.level > d.level)
    assert.equal(a.width + d.width, 0)
    assert.ok(b.width > c.width && c.width > 200)
    assert.equal(new Set(points.map((p) => p.seed)).size, points.length)
  }
})

test('Close taps stay separate. A ringing kick stays one strike.', () => {
  const take = play([
    [0, 880, 0, 84],
    [34, 1080, 0, 89],
    [58, 1190, 0, 87]
  ])
  const times = recordedContacts(take).map((p) => p.at)
  assert.equal(times.length, 3)
  assert.ok(Math.abs(times[1] - 34) < 2 && Math.abs(times[2] - 58) < 2)
  const kit = library.get('metro').open().patch
  const { id, key } = kit.pads[0]
  const samples = renderNote(kit, { keys: [key], pad: id, frames: 24000 })
  assert.equal(recordedContacts({ samples, rate: 48000 }).length, 1)
})

test('Replacing one stroke keeps the player and routing. Timing never silently clips.', () => {
  const s = new Session(library.get('tumbler').open().patch)
  s.select(s.pad, 'B')
  const hand = s.group[0].sources[0]
  const before = structuredClone(s.p)
  const take = play([
    [10, 500, 0, 54],
    [96, 2000, 800, 77]
  ])
  const trial = takeTrials(s)
  const count = media.frames.size
  const candidate = trial.replace(take, hand)
  assert.deepEqual(s.p, before)
  replaceMaterial(s, hand, take)
  trial.release()
  assert.equal(media.frames.size, count)
  assert.deepEqual(candidate.patch, s.p)
  assert.deepEqual(s.p.parts, before.parts)
  assert.deepEqual(s.p.links, before.links)
  const [first, last] = s.val(hand, 'contacts')
  assert.equal(first.at, 0)
  assert.ok(Math.abs(last.at - 86) < 1)
  s.undo()
  assert.deepEqual(s.p, before)
  const samples = new Float32Array((contactPoint.at.max + 125) * 48)
  const over = { samples, rate: 48000 }
  assert.throws(() => trial.replace(over, hand), /sound/)
  samples[0] = samples[30000] = 1
  assert.equal(recordedContacts(over)[1].at, 625)
  samples[samples.length - 1200] = 1
  assert.throws(() => replaceMaterial(s, hand, over), /Choose hits within/)
  assert.deepEqual(s.p, before)
})
