'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play } = require('./support/stereo.cjs')
const { math, renderNote } = require('./setup.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPad, addPart, addSource, replace } = require('../../src/editor/model/compose.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { contact } = require('../../src/editor/model/contact.js')
const { addWire } = require('../../src/editor/model/oscillators.js')
const { hitLaunch, grainRead, limits } = require('../../src/knf/patch/catalog.js')

const flat = media.fromSamples(new Float32Array(4801).fill(0.25), 48000, 'Flat')
const point = (at, level) => ({ ...contact.make(), at, level })

function pair(contacts, device) {
  const p = build('Touch', device)
  const pad = device === 'Drum' ? addPad(p, 'Skin', 48).id : ''
  const b = addPart(
    p,
    'take',
    'Cut',
    pad,
    {
      asset: { id: flat },
      clock: grainRead,
      gate: hitLaunch,
      seek: 50,
      size: 5,
      skew: 10,
      spray: 0
    },
    { a: 0.1, s: 100 }
  )
  // the listener precedes its silent driver in the editor.
  const take = b.sources[0]
  const hand = addSource(p, b, 'contact', { contacts, level: 0 })
  take.triggerFrom = hand.id
  return { p, b, hand, take }
}

test('Unsorted contacts land at sample offsets with their own accents', () => {
  const { p, take, hand } = pair([point(11.33, -20), point(1.32, 80), point(5, 0)])
  hand.stretch = 1.5
  const first = Math.ceil(1.32 * 1.5 * 48)
  const next = Math.ceil(11.33 * 1.5 * 48)
  const { samples, info } = play(p, take)(1100)
  assert.equal(samples.findIndex(Boolean), first + 1)
  assert.ok(samples.slice(first + 241, next + 1).every((v) => v === 0))
  assert.ok(Math.abs(samples[next + 24] / samples[first + 24] - 0.25) < 1e-5)
  const meter = info().levels[take.id]
  assert.ok(Math.abs(meter.input - 0.8) < 1e-6)
  assert.equal(meter.output, 1)
})

test('A dense drawing can launch every grain, even at the same frame', () => {
  const points = Array.from({ length: limits.contacts }, (_, i) => point(i % 2 ? 0 : 0.5, 50))
  const { p, b, take, hand } = pair(points)
  const other = addSource(p, b, 'take', {
    asset: take.asset,
    clock: grainRead,
    gate: hitLaunch,
    triggerFrom: hand.id
  })
  const run = play(p)
  const info = run(32).info()
  for (const id of [take.id, other.id]) assert.equal(info.grains[id].length, 2 * limits.contacts)
  assert.equal(run(96).info().levels[take.id].output, 0)
  hand.on = 0
  assert.ok(play(p)(512).samples.every((v) => v === 0))
})

test('One trigger connection follows the drawing and launch choice on each stroke', () => {
  const { p, b, take, hand } = pair([point(1, 80)], 'Drum')
  const pad = b.pad
  take.gate = 2
  p.local[pad + 'B'] = {
    [take.id + '.gate']: hitLaunch,
    [hand.id + '.contacts']: [point(4, 20)],
    [hand.id + '.stretch']: 2
  }
  const playStroke = (alt) => renderNote(p, { keys: [48], frames: 512, pad, alt })
  assert.equal(playStroke(false).findIndex(Boolean), 1)
  assert.equal(playStroke(true).findIndex(Boolean), 385)
  p.local[pad + 'B'][hand.id + '.spacing'] = 0.25
  assert.equal(playStroke(true).findIndex(Boolean), 97)
  delete take.triggerFrom
  assert.ok(playStroke(true).every((v) => v === 0))
})

test('Dust launches a grain on each impact, with its accent and no direct sound', () => {
  const { p, b, take } = pair([point(1, 20)])
  const dust = addSource(p, b, 'dust', { rate: 20, scatter: 93, level: 0, seed: 71 })
  take.triggerFrom = dust.id
  const impacts = math.dustImpacts(dust, 0, 8).impacts.slice()
  const run = play(p, take)
  const frames = 16000
  const samples = run(frames).samples
  let at = 0
  for (let i = 0; i < impacts.length && at + 240 < frames; i += 2) {
    const frame = Math.floor(at)
    assert.equal(samples[frame], 0)
    assert.ok(samples[frame + 1] > 0)
    assert.equal(samples[frame + 241], 0)
    assert.ok(Math.abs(samples[frame + 24] / samples[24] - impacts[i]) < 1e-5)
    at += (impacts[i + 1] * 48000) / dust.rate
  }

  Object.assign(dust, { size: 8, level: 91, pan: 60 })
  assert.deepEqual(play(p, take)(frames).samples, samples)
  dust.on = 0
  assert.ok(play(p, take)(frames).samples.every((v) => v === 0))
})

test('A periodic stream stays on the same samples across buffer boundaries', () => {
  const { p, b, take } = pair([point(0, 50)])
  const dust = addSource(p, b, 'dust', { rate: 100, scatter: 0, level: 0 })
  take.triggerFrom = dust.id
  const run = play(p, take)
  const frames = 480 * 7
  const samples = play(p, take)(frames).samples
  // Skip the part's opening attack when comparing successive hits.
  for (let i = 2; i < 7; ++i)
    assert.deepEqual(samples.slice(i * 480, (i + 1) * 480), samples.slice(480, 960))
  for (let i = 0; i < frames; i += 73) {
    assert.deepEqual(run(Math.min(73, frames - i)).samples, samples.slice(i, i + 73))
  }
})

test('Only impact sources in the same part can supply grain triggers', () => {
  const { p, b, take, hand } = pair([point(1, 50)])
  const foreign = addPart(p, 'contact').sources[0]
  const wrong = addSource(p, b, 'noise')
  for (const id of [take.id, foreign.id, wrong.id, p.main.id, 'n999', 2]) {
    take.triggerFrom = id
    assert.throws(() => validate(p))
  }
  take.triggerFrom = hand.id
  hand.triggerFrom = take.id
  assert.throws(() => validate(p))
  delete hand.triggerFrom
  validate(p)
})

test('A muted driver cannot inherit events from another part or stroke', () => {
  const { p, b, take, hand } = pair([point(2, 76)], 'Drum')
  const pad = b.pad
  const second = addPart(p, 'take', 'Rim', pad, {
    asset: take.asset,
    clock: grainRead,
    gate: hitLaunch
  })
  const other = second.sources[0]
  const muted = addSource(p, second, 'contact', { level: 0, on: 0, contacts: [point(3, 15)] })
  other.triggerFrom = muted.id
  p.local[pad + 'B'] = { [hand.id + '.on']: 0 }
  const both = (m) => {
    const run = play(p, m)
    run(0).post({ type: 'on', id: 'other', key: 48, pad, alt: true, v: 90 })
    return run(512).samples
  }
  const one = play(p, take)(512).samples
  assert.ok(one.some(Boolean))
  assert.deepEqual(both(take), one)
  assert.ok(both(other).every((v) => v === 0))
  muted.on = 1
  assert.equal(both(other).findIndex(Boolean), 145)
})

test('Redrawing a ringing hit affects the next strike, while Touch stays live', () => {
  const { p, take, hand } = pair([point(5, 70)])
  const run = play(p, take)
  const { post } = run(96)
  const change = (key, value) => post({ type: 'panel', changes: [{ id: hand.id, key, value }] })
  change('contacts', [point(1, -40)])
  change('touch', -90)
  const sounding = run(512)
  assert.equal(sounding.samples.findIndex(Boolean), 145)
  assert.ok(sounding.info().levels[take.id].input < 0.65)
  change('touch', 0)
  post({ type: 'on', id: 'next', key: 48, v: 112 })
  const second = run(384)
  assert.equal(second.samples.findIndex(Boolean), 49)
  assert.ok(Math.abs(second.info().levels[take.id].input - 0.4) < 1e-6)
})

test('A parked oscillator can feed the opposite way without creating an audio cycle', () => {
  const { p, b, take, hand } = pair([point(2, 80)])
  replace(p, hand, 'osc')
  replace(p, take, 'osc')
  addWire(p, b, take, hand)
  validate(p)
  const saved = take.variants.take
  saved.triggerFrom = take.id
  assert.throws(() => validate(p))
  saved.triggerFrom = hand.id
  replace(p, take, 'take')
  replace(p, hand, 'contact')
  const restored = media.open(media.pack(p)).patch
  assert.equal(restored.parts[0].sources[0].triggerFrom, hand.id)
  assert.equal(play(restored, take)(128).samples.findIndex(Boolean), 97)
})

test('A row tap follows grains in flight and keeps the overlapping stereo voices intact', () => {
  const { p, take } = pair([point(3, -56), point(0, 83), point(3, 18)])
  Object.assign(take, { size: 100, spread: 80, spray: 9 })
  const all = play(p, take)(2048)
  const first = play(p, take, 'contact', [1])(2048)
  const part = play(p, take, 'contact', [0, 2])
  const group = part(2048)
  for (const side of ['samples', 'right']) {
    assert.equal(group[side].findIndex(Boolean), 145)
    assert.equal(first[side].findIndex(Boolean), 1)
    assert.ok(all[side].every((v, i) => Math.abs(v - first[side][i] - group[side][i]) < 1e-7))
  }

  group.post({ type: 'listen', id: take.id, band: 'contact', index: [1] })
  const retapped = part(512)
  assert.deepEqual(
    retapped.samples.slice(-128),
    play(p, take, 'contact', [1])(2560).samples.slice(-128)
  )
  group.post({ type: 'listen', id: '' })
  const resumed = part(1024)
  const mix = play(p)(3584)
  assert.deepEqual(resumed.samples.slice(-512), mix.samples.slice(-512))
  assert.deepEqual(resumed.right.slice(-512), mix.right.slice(-512))
})

test('Reconnecting a Take leaves earlier grains sounding but retires their row assignment', () => {
  const { p, b, take } = pair([point(0, 60)])
  take.size = 90
  const next = addSource(p, b, 'contact', { level: 0, contacts: [point(42, 75)] })
  const heard = play(p, take, 'contact', [0])
  const previous = heard(256)
  take.triggerFrom = next.id
  previous.post({ type: 'program', patch: p, restart: false })
  assert.ok(heard(512).samples.some(Boolean))
  previous.post({ type: 'listen', id: take.id, band: 'contact', index: [0] })
  const after = heard(1536)
  assert.ok(after.samples.slice(512, 1248).every((x) => x === 0))
  assert.ok(after.samples.slice(1249).some(Boolean))
})
