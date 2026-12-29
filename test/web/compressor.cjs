'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert, addMod, replace } = require('../../src/editor/model/compose.js')
const { groups } = require('../../src/editor/model/groups.js')
const { validate } = require('../../src/editor/model/material.js')
const { copy } = require('../../src/editor/model/patch.js')
const { copyInsert, pasteInsert } = require('../../src/editor/model/transfer.js')
const { clean } = require('../../src/editor/model/cleanup.js')
const { Session } = require('../../src/editor/model/session.js')

function pair() {
  const p = build('Duck')
  const kick = addPart(p, 'osc', 'Kick', '', { shape: 0 }, { pan: 100, s: 100 })
  const bass = addPart(p, 'osc', 'Bass', '', { shape: 1 }, { pan: -100, s: 100 })
  const path = groups.add(p, [bass], 'Low')
  const comp = insert(p, path, 'compressor', {
    listen: kick.id, cut: 0, threshold: -36, ratio: 4, a: 1
  })
  p.main.level = -24
  return { p, kick, bass, comp }
}

test('the curve shows the same knee and ratio as the playing compressor', () => {
  const { p, comp } = pair()
  const ratio = new Session(p).param(comp, 'ratio')
  assert.equal(ratio.format(), '4:1')
  assert.equal(ratio.parse('2.5:1'), 2.5)
  const curve = math.compression({ threshold: -20, ratio: 4 }, -60, 0)
  const output = (db) => curve[((db + 60) * (curve.length - 1)) / 60]
  assert.equal(output(-25), -25)
  assert.equal(output(-20), -20.5625)
  assert.equal(output(0), -15)
})

test('a part can key a group and a Follower together without leaking into the group', () => {
  const { p, kick, comp } = pair()
  const plain = play(p)(4096)
  const follower = addMod(p, 'follower', 'Level', { listen: kick.id })
  const { samples, right, info } = play(p)(4096)
  const first = info()
  assert.deepEqual(samples, plain.samples)
  assert.deepEqual(right, plain.right)
  assert.ok(first.levels[follower.id].output > 0)
  const meter = first.compression[comp.id]
  assert.ok(meter.reduction > 6 && meter.wetEnergy < meter.dryEnergy)
  assert.equal(info().compression[comp.id].reduction, 0)
  const key = play(p, comp, 'detector')(4096)
  assert.ok(key.samples.every((x) => x === 0))
  assert.deepEqual(key.right, right)
  comp.mix = 0
  const dry = play(p)(4096)
  assert.ok(difference(samples, dry.samples) > .001)
  assert.deepEqual(right, dry.right)
  const wet = play(p, comp, 'wet')(4096)
  assert.deepEqual(wet.samples, samples)
  assert.ok(wet.right.every((x) => x === 0))
})

test('a missing key returns to Self and copying a compressor never borrows an unrelated part', () => {
  const { p, kick, comp } = pair()
  const other = pair()
  pasteInsert(other.p, copyInsert(p, comp), null)
  assert.equal(other.p.bus.at(-1).listen, undefined)
  validate(other.p)
  replace(p, comp, 'drive')
  validate(copy(p))
  replace(p, comp, 'compressor')
  assert.equal(comp.listen, kick.id)
  p.parts.shift()
  assert.throws(() => validate(copy(p)))
  clean(p)
  assert.equal(comp.listen, undefined)
  validate(p)
})
