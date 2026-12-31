'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { host } = require('./support/host.cjs')
const { library } = require('./setup.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addEvent, insert, clean } = require('../../src/editor/model/compose.js')
const { groups } = require('../../src/editor/model/groups.js')
const { media } = require('../../src/editor/model/material.js')
const peak = (row) => row.reduce((m, x) => Math.max(m, Math.abs(x)), 0)
const error = (row, ref, start = 0) => peak(row.map((v, i) => (i < start ? 0 : v - ref[i])))
const flat = { a: 0.1, d: 1, s: 100, r: 1, level: 3.0103 }

function strings(standing = true, pan = 0) {
  const patch = build('Strike')
  const donor = addPart(
    patch,
    'contact',
    'Mallet',
    '',
    {
      contacts: library.get('knock').open().patch.parts[0].sources[0].contacts,
      track: 0,
      level: 100
    },
    { ...flat, pan }
  )
  donor.keyHigh = 47
  const tone = { decay: 2600, position: 21, damp: 41, stiffness: 2 }
  const mic = addPart(
    patch,
    standing ? 'soundboard' : 'receive',
    'Strings',
    '',
    {
      listen: donor.id,
      ...(standing ? tone : {})
    },
    flat
  )
  mic.keyLow = 48
  if (!standing) insert(patch, mic, 'string', tone)
  groups.add(patch, [donor], 'Dry').level = 0
  patch.main.level = -9
  patch.parts.reverse()
  clean(patch)
  return { patch, pickup: mic.sources[0] }
}

test('a late pickup hears the string that started ringing before the key came down', () => {
  for (const [rate, key, pan] of [
    [44100, 48, -33],
    [48000, 62, 0],
    [96000, 71, 58]
  ]) {
    const { patch, pickup } = strings(true, pan)
    const actual = host(media.open(media.pack(patch)).patch, rate)
    const whole = host(strings(false, pan).patch, rate)
    whole.on(key, 'wire', 127)
    // Open the reference Amp before the hit so its attack cannot shape the impulse.
    whole.run(25)
    actual.run(25)
    for (const a of [whole, actual]) a.on(36, 'hit', 127)
    const wait = Math.round(0.154 * rate) + 11
    assert.equal(peak(actual.render(wait, 107)[0]), 0)
    const levels = actual.info().outlets[pickup.id]
    assert.equal(levels.length, 48)
    assert.ok(levels.slice(0, 24).every((x) => x > 0))
    assert.equal(peak(levels.slice(24)), 0)
    whole.render(wait, 23)
    actual.on(key, 'wire', 127)
    const live = actual.render(3469, 31)
    const ref = whole.render(3469, 256)
    for (let i = 0; i < 2; ++i) {
      assert.ok(peak(live[i]) > 1e-4)
      assert.ok(error(live[i], ref[i], 96) < 1e-6)
    }
    assert.ok(actual.info().outlets[pickup.id][24 + key - 48] > 0.999)
    actual.post({ type: 'panic' })
    actual.on(key)
    assert.equal(peak(actual.run(40)), 0)
  }
})

test('Move blends neighbouring strings, clamps at each edge and leaves the bank tuned', () => {
  const { patch, pickup } = strings()
  const a = host(patch)
  a.on(36, 'hit', 127)
  a.on(60, 'mic', 127)
  a.run(60)
  for (const [shift, at] of [
    [2.5, 14.5],
    [-21, 0],
    [23, 23],
    [0, 12]
  ]) {
    a.change(pickup, 'shift', shift)
    a.run(60)
    a.info()
    const heard = a.run(12)
    const gains = a.info().outlets[pickup.id].slice(24)
    assert.ok(peak(heard) > 0)
    assert.ok(Math.abs(gains.reduce((sum, x) => sum + x * x, 0) - 1) < 1e-5)
    assert.ok(Math.abs(gains.reduce((sum, x, i) => sum + i * x * x, 0) - at) < 1e-4)
  }
})

test('Afterimage plays the same single strike before its pickup begins to move', () => {
  const { patch, other } = library.get('afterimage').open()
  const play = (p) => {
    assert.equal(p.seq.events.length, 1)
    const a = host(p)
    a.post({ type: 'loop', play: true })
    return a.run(3000)
  }
  const a = play(patch),
    b = play(other)
  assert.deepEqual(a.subarray(0, 18000), b.subarray(0, 18000))
  assert.ok(peak(a.subarray(0, 18000)) > 0.1)
  assert.ok(error(a, b, 20000) > 0.05)
  const fixed = host(other)
  fixed.on(50)
  fixed.run(600)
  fixed.post({ type: 'wheel', value: 1 })
  fixed.run(40)
  fixed.info()
  fixed.run(10)
  assert.ok(fixed.info().outlets[other.parts[0].sources[0].id][24 + 16] > 0.99)
})
