'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, math, renderNote } = require('./setup.cjs')
const { insert } = require('../../src/editor/model/chain.js')
const { Session } = require('../../src/editor/model/session.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { replace } = require('../../src/editor/model/exchange.js')
const {
  convolveTake,
  impulseRange,
  selectedCut,
  replaceMaterial
} = require('../../src/editor/model/capture.js')
const { copyInsert, pasteInsert } = require('../../src/editor/model/transfer.js')

function hit(length = 326, rate = 48000) {
  const samples = new Float32Array(length)
  samples[0] = 0.7
  samples[193] = -0.32
  return { samples, rate, title: 'Knock' }
}

test('a convolver carries its recording through a parked engine and a nested copy', () => {
  const s = new Session(library.get('init').open().patch)
  const m = convolveTake(s, hit())
  assert.equal(m.kind, 'convolve')
  assert.equal(media.pack(s.p).recordings.length, 1)
  const original = m.asset.id
  const loop = insert(s.p, null, 'echo')
  const copy = pasteInsert(s.p, copyInsert(s.p, m), loop)
  assert.equal(copy.asset.id, original)
  assert.equal(media.pack(s.p).recordings.length, 1)
  replace(s.p, m, 'drive')
  replace(s.p, copy, 'eq')
  const saved = media.pack(s.p)
  assert.equal(saved.recordings.length, 1)
  assert.equal(media.active(s.p).length, 0)
  const loaded = media.open(saved).patch
  const bus = loaded.bus[0]
  replace(loaded, bus, 'convolve')
  const wet = loaded.bus[1].fx[0]
  replace(loaded, wet, 'convolve')
  assert.equal(bus.asset.id, wet.asset.id)
  assert.equal(media.active(loaded).length, 1)
  const audio = renderNote(loaded, { frames: 8192, keys: [57] })
  assert.ok(audio.some((x) => x !== 0) && audio.every(Number.isFinite))
})

test('replace preserves the reversible cut and its tuning and undoes in one step', () => {
  const s = new Session(library.get('luma').open().patch)
  const ir = convolveTake(s, hit(1201))
  const old = ir.asset.id
  Object.assign(ir, { start: 25, time: 2, pitch: 7, reverse: 1 })
  const replacement = hit(1201)
  replacement.samples[395] = 0.5
  replaceMaterial(s, ir, replacement)
  assert.notEqual(ir.asset.id, old)
  const range = impulseRange(replacement, ir)
  assert.equal(range.ms, 2)
  assert.equal(range.b, 25)
  const take = selectedCut(s, ir)
  assert.equal(take.samples.length, 96)
  assert.ok(Math.abs(take.samples[0] - 0.5) < 0.0001)
  assert.equal(ir.pitch, 7)
  s.undo()
  assert.equal(s.p.bus.at(-1).asset.id, old)
  s.undo()
  assert.notEqual(s.p.bus.at(-1).kind, 'convolve')
})

test('the response plot preserves phase and the direct signal at every mix', () => {
  const recording = hit()
  const m = { kind: 'convolve', fade: 0, mix: 100, trim: -3, recording }
  const hz = [20, 100, 800, 4500, 12000]
  const { curve } = math.filterStage(m, hz, 60, recording.rate)
  const energy = Math.hypot(0.7, 0.32)
  for (const [i, f] of hz.entries()) {
    const t = (2 * Math.PI * f * 193) / recording.rate
    const k = 10 ** (-3 / 20) / energy
    assert.ok(Math.abs(curve[i * 2] - k * (0.7 - 0.32 * Math.cos(t))) < 1e-5)
    assert.ok(Math.abs(curve[i * 2 + 1] - k * 0.32 * Math.sin(t)) < 1e-5)
  }
  const mixed = math.filterStage({ ...m, mix: 50 }, hz, 60, recording.rate)
  for (let i = 0; i < curve.length; i++)
    assert.ok(Math.abs((curve[i] + (1 - (i % 2))) * Math.SQRT1_2 - mixed.curve[i]) < 1e-5)
})

test('a sample and an insert can share the same stored audio and reject a missing ID', () => {
  const p = library.get('carbonPaper').open().patch
  const m = p.parts[0].sources[0]
  const orig = media.pack(p).recordings.length
  const fx = insert(p, null, 'convolve', { asset: { ...m.asset } })
  assert.equal(media.pack(p).recordings.length, orig)
  fx.asset.id = 'missing'
  assert.throws(() => validate(p), /recording|sample/i)
})
