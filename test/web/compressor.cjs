'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const {
  addPart,
  insert,
  addMod,
  remove,
  replace,
  route,
  copyResponse,
  pasteResponse
} = require('../../src/editor/model/compose.js')
const { fields } = require('../../src/knf/patch/catalog.js')
const { groups } = require('../../src/editor/model/groups.js')
const { validate } = require('../../src/editor/model/material.js')
const { copy, signals, incoming } = require('../../src/editor/model/patch.js')
const {
  copyInsert,
  pasteInsert,
  paste,
  copyParts,
  localParts
} = require('../../src/editor/model/transfer.js')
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

test('gain reduction drives notes, Via and the detector itself at a stable control rate', () => {
  const { p, comp, bass } = pair()
  comp.mix = 0
  const drive = insert(p, null, 'drive', { drive: 3 })
  const heat = addMod(p, 'macro', 'Heat', { value: 100 })
  const sum = addMod(p, 'combine')
  route(p, heat, drive, 'drive', 18, comp)
  route(p, comp, bass.amp, 'pan', 37)
  route(p, comp, sum, 'left')
  route(p, sum, comp, 'threshold', 5)
  assert.throws(() => route(p, sum, sum, 'right'), /back into itself/)
  const playThrough = play(p)
  const full = playThrough(4096)
  const render = play(p)
  const split = [17, 29, 2087, 1963].flatMap((n) => [...render(n).samples])
  assert.deepEqual(Float32Array.from(split), full.samples)
  const info = full.info()
  const x = info.x[comp.id]
  const value = (m, key) => info.controls[m.id][fields[m.kind].indexOf(key)]
  assert.ok(x > 0.5 && x < 1)
  assert.ok(Math.abs(info.x[sum.id] - x) < 1e-6)
  assert.ok(Math.abs(value(comp, 'threshold') - (comp.threshold + 5 * x)) < 1e-6)
  assert.ok(Math.abs(value(bass.amp, 'pan') - (bass.amp.pan + 37 * x)) < 1e-6)
  assert.ok(Math.abs(value(drive, 'drive') - (drive.drive + 18 * x)) < 1e-6)
  full.post({ type: 'panel', changes: [{ id: comp.id, key: 'on', value: 0, scope: '' }] })
  const bypass = playThrough(1024).info()
  assert.equal(bypass.x[comp.id], 0)
  assert.equal(bypass.controls[drive.id][fields.drive.indexOf('drive')], drive.drive)
})

test('exchanging either end of a reduction assignment parks the wiring until it returns', () => {
  const { p, comp } = pair()
  const drive = insert(p, null, 'drive', { drive: 3 })
  const link = route(p, comp, drive, 'drive', 18)
  route(p, comp, comp, 'threshold', 2)
  replace(p, drive, 'echo')
  replace(p, comp, 'drive')
  assert.ok(!signals(p).some((m) => m.id === comp.id))
  validate(copy(p))
  replace(p, drive, 'drive')
  assert.equal(play(p)(4096).info().controls[drive.id][fields.drive.indexOf('drive')], 3)
  replace(p, comp, 'compressor')
  assert.equal(incoming(p, drive.id, 'drive')[0].id, link.id)
  assert.ok(play(p)(4096).info().controls[drive.id][fields.drive.indexOf('drive')] > 10)
})

test('a copied patch keeps local reduction connections and drops unrelated ones', () => {
  const { p, comp, bass } = pair()
  assert.equal(signals(p).find((m) => m.id === comp.id).name, 'Gain reduction')
  const depth = route(p, comp, bass.amp, 'pan', 10)
  route(p, 'wheel', bass.amp, 'level', 9, comp)
  const response = copyResponse(p, depth)
  assert.equal(pasteResponse(p, response, comp, 'threshold').from, comp.id)
  const duplicate = paste(p, localParts(p, [bass]))
  assert.equal(incoming(p, duplicate.amp.id, 'pan')[0].from, comp.id)

  const other = pair()
  const borrowed = paste(other.p, copyParts(p, [bass]))
  assert.deepEqual(incoming(other.p, borrowed.amp.id).map((l) => [l.from, l.via]), [['wheel', '']])
  assert.throws(() => pasteResponse(other.p, response, borrowed.amp, 'pan'), /output/)
  const twin = pasteInsert(other.p, copyInsert(p, comp), null)
  assert.equal(incoming(other.p, twin.id, 'threshold')[0].from, twin.id)
  validate(other.p)
  remove(p, comp)
  assert.deepEqual(incoming(p, bass.amp.id).map((l) => [l.from, l.via]), [['wheel', '']])
  validate(p)
})
