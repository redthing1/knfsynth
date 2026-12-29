'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, math, renderNote } = require('./setup.cjs')
const { chain, insert } = require('../../src/editor/model/chain.js')
const { Session } = require('../../src/editor/model/session.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { replace } = require('../../src/editor/model/exchange.js')
const {
  convolveTake,
  impulseRange,
  impulseStart,
  impulseView,
  selectedCut,
  replaceMaterial
} = require('../../src/editor/model/capture.js')
const { copyInsert, pasteInsert } = require('../../src/editor/model/transfer.js')
const { filterPath, impulseSampler, responseOf } = require('../../src/editor/model/filter_path.js')
const { measure } = require('./support/response.cjs')

function hit(length = 326, rate = 48000) {
  const samples = new Float32Array(length)
  samples[0] = 0.7
  samples[193] = -0.32
  return { samples, rate, title: 'Knock' }
}

test('a long take opens on a hit, with exact access to the quiet answer and both ends', () => {
  const s = new Session(library.get('init').open().patch)
  const rate = 44100
  const samples = new Float32Array(rate * 3 + 1)
  samples[rate] = 0.25
  samples[2 * rate] = -0.8
  const take = { samples, rate, title: 'Two hits' }
  const ir = convolveTake(s, take)
  const where = s.param(ir, 'start').alternate()
  assert.ok(Math.abs(where.to(ir.start) - 2000) < 1e-8)
  assert.equal(ir.time, 64)
  assert.ok(Math.abs(where.to(impulseStart(take, 0.34, 0.05)) - 1000) < 1e-8)
  assert.equal(impulseStart(take, 0.2, 0.05), 20)
  assert.ok(selectedCut(s, ir).samples[0] < -0.79)
  for (const start of [0, ir.start, 99.9, 100]) {
    for (const time of [0.25, 10, 64]) {
      const range = impulseRange(take, { start, time, reverse: 1 })
      const zoom = impulseView(take, range)
      assert.ok(zoom.first >= 0 && zoom.first + zoom.width < samples.length)
      assert.ok(zoom.scale < 0.04)
      const x = (range.b - zoom.left) / zoom.scale
      const y = (range.a - zoom.left) / zoom.scale
      assert.ok(x >= -1e-9 && y <= 100 + 1e-9)
      const n = 1 + Math.round((y - x) * 0.01 * zoom.width)
      assert.equal(n, Math.round((range.ms * rate) / 1000))
    }
  }
  const click = hit()
  assert.equal(impulseView(click, impulseRange(click, ir)).scale, 1)
})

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

test('an impulse keeps phase with a parallel branch and a filter after the join', () => {
  const s = new Session(library.get('init').open().patch)
  const ir = convolveTake(s, hit())
  const split = chain.split(s.p, ir)
  const eq = insert(s.p, null, 'eq', { freq2: 1200, gain2: -6 })
  const path = filterPath(s.p, ir)
  assert.deepEqual(path.stages, [split, eq])
  assert.ok(path.fields.includes(ir.id + '.pitch'))
  const hz = [97, 411, 1200, 5402]
  const transfer = (m) => {
    if (m === ir) m = { ...m, recording: media.frames.get(m.asset.id) }
    return math.filterStage(m, hz, 60, 48000)
  }
  split.lanes[1].invert = 1
  const result = responseOf(path.stages, hz.length, (m, k) => m[k], transfer)
  for (const [i, f] of hz.entries()) {
    const point = result.slice(i * 2, i * 2 + 2)
    const measured = measure(path.stages, f, 0.00001, 48000, point)
    assert.ok(measured.error < 0.00005, JSON.stringify(measured))
  }
})

test('sweeping an adjacent filter only samples new impulse frequencies', () => {
  const queries = []
  const m = { kind: 'convolve', pitch: 0, recording: hit() }
  const sample = impulseSampler((m, hz, rate) => {
    queries.push(hz)
    return math.filterStage(m, hz, 60, rate).curve
  })
  const first = [35, 110, 320, 440, 441]
  sample(m, first, 48000).curve.fill(0)
  const moved = [35, 320, 340, 440, 440]
  const next = sample(m, moved, 48000).curve
  assert.deepEqual(next, math.filterStage(m, moved, 60, 48000).curve)
  sample(m, moved, 48000)
  m.pitch = 1
  sample(m, first, 48000)
  sample(m, first, 96000)
  sample({ ...m, recording: hit() }, moved, 96000)
  assert.deepEqual(queries, [first, [340], first, first, moved])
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
