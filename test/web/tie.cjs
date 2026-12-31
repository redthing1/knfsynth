'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { host } = require('./support/host.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addEvent, clean } = require('../../src/editor/model/compose.js')
const { media } = require('../../src/editor/model/material.js')
const peak = (row) => row.reduce((m, x) => Math.max(m, Math.abs(x)), 0)

function tied() {
  const p = build('One long key')
  addPart(p, 'osc', 'Tone', '', { shape: 0, level: 35 }, { a: 0.1, d: 1, s: 100, r: 3 })
  p.seq.steps = 4
  p.seq.bpm = 150
  p.seq.events = []
  addEvent(p, 0, { key: 61, v: 112, hold: 4, tie: 1 })
  clean(p)
  return media.open(media.pack(p)).patch
}
test('a tied full-length step holds the same voice across wraps, until Stop', () => {
  const p = tied()
  const a = host(p)
  a.post({ type: 'loop', play: true })
  const manual = host(p)
  manual.on(61, 'key', 112)
  const voice = a.run(1320)
  assert.ok(peak(voice) > 0.01)
  assert.deepEqual(voice, manual.run(1320))
  a.post({ type: 'loop', play: false })
  assert.equal(peak(a.run(80).subarray(500)), 0)
  p.seq.events[0].tie = 0
  const normal = host(p)
  normal.post({ type: 'loop', play: true })
  const struck = normal.run(1000)
  assert.deepEqual(struck.subarray(0, 18000), voice.subarray(0, 18000))
  assert.ok(peak(struck.map((x, i) => x - voice[i])) > 0.01)
})
test('removing, shortening or repitching a tie releases only the automatic key', () => {
  for (const change of ['remove', 'hold', 'key', 'tie']) {
    const p = tied()
    const a = host(p)
    a.post({ type: 'loop', play: true })
    a.run(480)
    if (change === 'remove') {
      p.seq.events = []
      a.post({ type: 'phrase', patch: p })
    } else {
      a.change(p.seq.events[0], change, { hold: 1, key: 66, tie: 0 }[change])
    }
    assert.equal(peak(a.run(90).subarray(500)), 0)
    a.on(67)
    a.post({ type: 'loop', play: false })
    assert.ok(peak(a.run(500).subarray(500)) > 0.01)
  }
})
