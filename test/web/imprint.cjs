'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play, difference } = require('./support/stereo.cjs')
const { imprintBands } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert, remove, route } = require('../../src/editor/model/compose.js')
const { groups } = require('../../src/editor/model/groups.js')
const { Session } = require('../../src/editor/model/session.js')
const { media } = require('../../src/editor/model/material.js')
const { copy } = require('../../src/editor/model/patch.js')
const {
  freezeImprint,
  drawImprint,
  imprintAt,
  partnerTime
} = require('../../src/editor/model/imprint.js')
const {
  imprintChoice,
  copyImprint,
  listenFixed,
  pasteChoice,
  drawingChoices
} = require('../../src/editor/model/choices.js')
const { copyInsert, pasteInsert } = require('../../src/editor/model/transfer.js')

function pair() {
  const p = build('Borrow tone')
  p.main.level = -12
  // A 1 kHz key on the right controls a separately tuned tone on the left.
  const tone = { shape: 0, pitch: 35, cents: 21, level: 42 }
  const key = addPart(p, 'osc', 'Key', '', tone, { s: 100, a: 0.1, pan: 100 })
  const carrier = addPart(p, 'osc', 'Voice', '', tone, { s: 100, a: 0.1, pan: -100 })
  const lane = groups.add(p, [carrier], 'Colour')
  const fx = insert(p, lane, 'imprint', { listen: key.id, depth: 100 })
  return { p, key, tone: carrier.sources[0], fx }
}

const centre = (curve) => imprintBands[curve.indexOf(Math.max(...curve))].hz
const energy = (samples) => samples.subarray(8000).reduce((sum, x) => sum + x * x, 0)

test('Imprint shifts the spectral envelope without adding the other part or tuning the carrier', () => {
  const { p, tone, fx } = pair()
  const detector = play(p, fx, 'detector')(4000)
  assert.equal(Math.max(...detector.samples), 0)
  assert.ok(Math.max(...detector.right) > 0.01)
  const response = (pitch, shift) => {
    tone.pitch = pitch
    fx.shift = shift
    const wet = play(p, fx, 'wet')(17600)
    const meter = wet.info().imprint[fx.id]
    assert.equal(centre(meter.source), 1000)
    assert.equal(centre(meter.output), 1000 * 2 ** (shift / 12))
    assert.equal(Math.max(...wet.right), 0)
    const after = wet.samples.subarray(8000)
    const crossings = after.filter((x, i) => x > 0 && after[i - 1] <= 0).length
    assert.ok(Math.abs(crossings - 200 * 2 ** ((pitch - 35) / 12)) <= 1)
    return energy(wet.samples)
  }
  assert.ok(response(35, 0) > 120 * response(23, 0))
  assert.ok(response(23, -12) > 120 * response(35, -12))
})

test('A flat imprint passes cleanly and the live response ignores render boundaries', () => {
  const { p, fx } = pair()
  fx.mix = 0
  const dry = play(p)().samples
  fx.mix = 100
  fx.motion = 0
  assert.deepEqual(play(p)().samples, dry)
  fx.motion = 100
  const contiguous = play(p)().samples
  assert.ok(difference(dry, contiguous) > 0.005)
  const render = play(p)
  const cut = [53, 6622, 27, 11298].flatMap((n) => [...render(n).samples])
  assert.deepEqual(Float32Array.from(cut), contiguous)
})

test('Morph blends the two drawings in dB before Follow, Shift and Detail', () => {
  const { p, fx } = pair()
  Object.assign(fx, { motion: 0, depth: 80, shift: 4, band13: -20, toBand13: 10 })
  const point = () => play(p)().info().imprint[fx.id].output[13]
  for (const [morph, db] of [
    [0, -16],
    [25, -10],
    [100, 8]
  ]) {
    fx.morph = morph
    assert.ok(Math.abs(point() - db) < 0.0001)
  }
  const held = point()
  fx.motion = 100
  const live = point()
  fx.motion = 50
  assert.ok(Math.abs(point() - (held + live) / 2) < 0.0001)
})

test('holding a tone in context keeps the carrier, key, other gestures and original patch', () => {
  const { p, fx } = pair()
  route(p, 'pressure', fx, 'motion', -100)
  route(p, 'wheel', fx, 'morph', 100)
  route(p, 'velocity', fx, 'shift', 8)
  const s = new Session(p)
  const trial = listenFixed(s, s.byId.get(fx.id), { motion: 0, morph: 100 })
  assert.equal(trial.monitor, undefined)
  assert.deepEqual(
    trial.patch.links.map((l) => l.on),
    [0, 0, 1]
  )
  assert.equal(trial.patch.parts.length, 2)
  assert.deepEqual(p, s.p)
  assert.equal(s.hasHistory, false)
})

test('a single tone still opens unchanged, with both ends available as ordinary controls', () => {
  const { p, fx } = pair()
  Object.assign(fx, { motion: 0, band13: -18 })
  const original = play(p)().samples
  delete fx.morph
  for (const { to } of imprintBands) delete fx[to]
  const { patch } = media.open(p)
  assert.deepEqual(play(patch)().samples, original)
  route(patch, 'velocity', fx, 'morph', 100)
  route(patch, 'velocity', fx, 'toBand13', 6)
  assert.ok(difference(play(patch)().samples, original) > 0.005)
})

test('Sweeping opposing bands through each other keeps the average level under control', () => {
  const p = build('Sweep')
  addPart(p, 'noise', 'Air', '', { level: 16 }, { s: 100 })
  const dry = play(p)(16384)
  const fx = insert(p, null, 'imprint', { motion: 0, depth: 125 })
  imprintBands.forEach(({ key }, i) => (fx[key] = i % 2 ? 12 : -30))
  const wet = play(p)
  const after = new Float32Array(dry.samples.length)
  for (let i = 0; i < after.length; i += 64) {
    const { samples, post } = wet(64)
    after.set(samples, i)
    post({
      type: 'panel',
      changes: [{ id: fx.id, key: 'shift', value: i % 128 ? 0 : 4, scope: '' }]
    })
  }
  assert.ok(energy(after) < energy(dry.samples))
})

test('A frozen colour survives removing the key, modulating an individual point and borrowing', () => {
  const patch = pair()
  const s = new Session(patch.p)
  const { p } = s
  const key = s.byId.get(patch.key.id)
  const fx = s.byId.get(patch.fx.id)
  fx.shift = -12
  const meter = play(p)().info().imprint[fx.id]
  freezeImprint(s, fx, meter.source)
  assert.equal(fx.motion, 0)
  assert.equal(centre(imprintBands.map(({ key }) => fx[key])), 1000)
  assert.equal(s.state.past.length, 1)
  const held = play(p, fx, 'wet')()
  assert.equal(centre(held.info().imprint[fx.id].output), 500)
  remove(p, key)
  assert.equal(fx.listen, undefined)
  assert.deepEqual(play(p, fx, 'wet')().samples, held.samples)
  route(p, 'velocity', fx, 'band13', -10)
  assert.ok(difference(play(p, fx, 'wet')().samples, held.samples) > 0.00001)
  const other = build('Borrowed')
  addPart(other)
  const pasted = pasteInsert(other, copyInsert(p, fx), null)
  assert.equal(pasted.band13, fx.band13)
  assert.equal(pasted.motion, 0)
  assert.equal(other.links[0].to, pasted.id)
  assert.equal(other.links[0].key, 'band13')
})

test('One drawing stroke captures the live shape, fills skipped bands and undoes together', () => {
  const patch = pair()
  const s = new Session(patch.p)
  const fx = s.byId.get(patch.fx.id)
  const before = copy(s.p)
  const source = play(s.p)().info().imprint[fx.id].source
  s.begin('Draw')
  const paint = drawImprint(s, fx, source)
  paint(18.5 / imprintBands.length, 6)
  paint(10.5 / imprintBands.length, -10)
  s.finish()
  assert.equal(fx.motion, 0)
  assert.equal(fx.band15, -2)
  assert.equal(fx.band1, -30)
  assert.equal(s.state.past.length, 1)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('drawing, replacing and freezing the second tone preserve the first and its routes', () => {
  const { p, fx } = pair()
  Object.assign(fx, { motion: 0, morph: 100, band13: 3, toBand13: -4 })
  route(p, 'wheel', fx, 'morph', -100)
  const s = new Session(p)
  const m = s.byId.get(fx.id)
  s.begin('Paint')
  drawImprint(s, m)(12.5 / imprintBands.length, -10)
  s.finish()
  assert.equal(m.band13, 3)
  assert.equal(m.toBand13, -10)

  const captured = imprintBands.map(() => 5)
  const replace = imprintChoice(s, captured, m)
  const trial = replace.hear()
  replace.commit()
  assert.deepEqual(s.p, trial.patch)
  assert.equal(m.band13, 3)
  assert.equal(m.toBand13, 5)

  m.motion = 50
  m.morph = 75
  const before = copy(m)
  freezeImprint(
    s,
    m,
    imprintBands.map(() => -8)
  )
  assert.equal(m.motion, 0)
  assert.equal(m.morph, 100)
  assert.equal(m.toBand13, -1.75)
  assert.equal(m.band13, 3)
  assert.deepEqual(s.p.links, p.links)
  s.undo()
  assert.deepEqual(s.byId.get(fx.id), before)
})

test('copying the effect carries two drawings, pasting just the tone takes their blend', () => {
  const { p, fx } = pair()
  const s = new Session(p)
  const from = imprintBands.map(() => 0)
  const pairSettings = { to: imprintBands.map(() => -12), morph: 25 }
  const copied = copyImprint(from, pairSettings)
  const trial = imprintChoice(s, from, null, pairSettings).hear()
  const pasted = pasteChoice(s, null, copied).commit()
  assert.deepEqual(s.p, trial.patch)
  assert.equal(pasted.morph, 25)
  assert.equal(pasted.toBand1, -12)
  const target = s.byId.get(fx.id)
  Object.assign(target, { morph: 100, band1: 8, shift: 4 })
  const [item] = drawingChoices(s, target, copied)
  item.choice.commit()
  assert.equal(target.band1, 8)
  assert.equal(target.toBand1, -3)
  assert.equal(target.morph, 100)
  assert.equal(target.shift, 4)
})

test('A take reads the same colour as the live detector at the selected time', () => {
  const { p, fx } = pair()
  const heard = play(p, fx, 'detector')(8193)
  const rate = 48000
  const tone = imprintAt({ samples: heard.right, rate }, 8193 / 48)
  assert.ok(difference(tone, heard.info().imprint[fx.id].source) < 1e-4)

  const take = { samples: new Float32Array(rate), rate }
  assert.equal(imprintAt(take, 100), null)
  take.samples.forEach((_, i, a) => {
    const pitch = i < rate / 2 ? 500 : 2000
    a[i] = 0.28 * Math.sin((2 * Math.PI * i * pitch) / rate)
  })
  assert.equal(centre(imprintAt(take, 430)), 500)
  assert.equal(centre(imprintAt(take, 920)), 2000)
  assert.equal(centre(imprintAt(take, partnerTime(take, 920))), 500)
  assert.equal(centre(imprintAt(take, partnerTime(take, 430))), 2000)
})

test('two short hits separated by silence make useful endpoints, even on a long recording', () => {
  const rate = 48000
  const take = { samples: new Float32Array(6 * rate), rate }
  const hit = (ms, hz, level) => {
    const first = ms * 48
    for (let i = 0; i < 2400; i++)
      take.samples[first + i] = level * Math.sin((2 * Math.PI * i * hz) / rate)
  }
  hit(40, 500, 0.4)
  hit(3050, 2000, 0.12)
  const other = partnerTime(take, 85)
  assert.ok(other > 3050 && other < 3100)
  assert.equal(centre(imprintAt(take, other)), 2000)
})

test('Keeping a moment preserves the wiring and matches the audition, adding it elsewhere needs no key', () => {
  const { p, fx } = pair()
  fx.shift = -12
  route(p, 'pressure', fx, 'band13', -7)
  const s = new Session(p)
  const before = copy(s.p)
  const source = play(p)().info().imprint[fx.id].source
  const replace = imprintChoice(s, source, s.byId.get(fx.id))
  const trial = replace.hear()
  assert.deepEqual(s.p, before)
  const changed = replace.commit()
  assert.deepEqual(s.p, trial.patch)
  assert.equal(changed.shift, -12)
  assert.equal(changed.listen, fx.listen)
  assert.equal(changed.motion, 0)
  assert.equal(changed.band13, Math.max(...source))
  assert.deepEqual(s.p.links, before.links)
  s.undo()
  assert.deepEqual(s.p, before)

  const other = build('Air')
  addPart(other, 'noise')
  const dest = new Session(other)
  const trialAdd = imprintChoice(dest, source).hear()
  const pasted = pasteChoice(dest, null, copyImprint(source)).commit()
  assert.equal(pasted.listen, undefined)
  assert.deepEqual(dest.p, trialAdd.patch)
})
