'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { trailBands, trailSteps } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert, route } = require('../../src/editor/model/compose.js')
const { copyInsert } = require('../../src/editor/model/transfer.js')
const { drawingChoices } = require('../../src/editor/model/choices.js')
const { Session } = require('../../src/editor/model/session.js')
const { stroke } = require('../../src/editor/model/stroke.js')
const { media } = require('../../src/editor/model/material.js')

function patch() {
  const p = build('Trails')
  p.seq.bpm = 100
  addPart(p, 'noise', 'Brush', '', { seed: 87 }, { a: 0.1, d: 250, s: 0 })
  const m = insert(p, null, 'trails', { mix: 100, feedback: 0 })
  return { p, m }
}

test('the band display and headphones follow the signal even on an empty step', () => {
  const { p, m } = patch()
  const { edges, spacing } = math.trails(m, 48000, p.seq.bpm)
  assert.equal(spacing, 7200)
  assert.equal(edges[0], 0)
  assert.equal(edges.at(-1), 24000)
  assert.ok(edges.every((v, i) => i === 0 || v > edges[i - 1]))
  const render = play(p)
  const { samples, info, post } = render(4096)
  assert.ok(samples.every((v) => Math.abs(v) < 1e-7))
  assert.ok(info().outlets[m.id].every((peak) => peak > 0))
  const low = play(p, m, 'bass')(4096)
  const high = play(p, m, 'air')(4096)
  assert.ok(difference(low.samples, samples) > 1e-5)
  assert.ok(difference(high.samples, low.samples) > 0.01)
  post({ type: 'freeze', id: m.id, down: true })
  render(512)
  assert.deepEqual(info().frozen[m.id], [spacing * trailSteps, spacing * trailSteps])
  post({ type: 'panic' })
  render(512)
  assert.deepEqual(info().frozen, {})
})

test('one stroke fills skipped bands and Paste steps leaves timing, assignments and repeats intact', () => {
  const { p } = patch()
  const target = insert(p, null, 'trails', { time: 95, sync: 0 })
  const tail = insert(p, target, 'shifter')
  route(p, 'wheel', target, 'arrival3', 2)
  const s = new Session(p)
  const [from, to] = s.p.bus
  const keys = trailBands.map((b) => b.key)
  s.edit('Draw', () => {
    const write = stroke(s, from, keys)
    write(0.5 / keys.length, 0)
    write(1 - 0.5 / keys.length, trailSteps)
  })
  const before = media.pack(s.p)
  const [paste] = drawingChoices(s, to, copyInsert(s.p, from))
  const heard = paste.choice.hear().patch
  assert.deepEqual(media.pack(s.p), before)
  paste.choice.commit()
  assert.deepEqual(s.p, heard)
  assert.deepEqual(
    keys.map((k) => s.p.bus[1][k]),
    keys.map((_, i) => i)
  )
  assert.equal(s.p.bus[1].time, 95)
  assert.equal(s.p.bus[1].sync, 0)
  assert.equal(s.p.bus[1].fx[0].id, tail.id)
  assert.equal(s.targets.has(target.id + '.arrival3'), true)
  s.undo()
  assert.deepEqual(media.pack(s.p), before)
})
