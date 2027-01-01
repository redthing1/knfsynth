'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { addPart, addMod, replace, route } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { Session } = require('../../src/editor/model/session.js')
const { bends } = require('../../src/editor/modules/tone.js')
const { media } = require('../../src/editor/model/material.js')

function layer(options) {
  const p = build('Motion')
  const b = addPart(p, 'osc', 'Reed', '', { width: 0, ...options })
  return { p, src: b.sources[0] }
}

test('A sweep uses the same continuous shape as a saved wave and warp gesture', () => {
  const { p } = layer({ shape: 2 })
  const saw = play(p)().samples
  const s = new Session(p)
  const src = s.p.parts[0].sources[0]
  s.begin('Shape')
  s.update(src, 'shape', 2.5)
  s.update(src, 'skew', 73)
  s.finish()
  const saved = media.open(s.p).patch
  const reference = play(saved)().samples
  assert.ok(difference(saw, reference) > 0.03)
  assert.equal(s.param(src, 'shape').format(), 'Saw → Pulse 50%')

  s.undo()
  assert.deepEqual(play(s.p)().samples, saw)
  const control = addMod(s.p, 'macro', 'Roll', { value: 50 })
  const reed = s.p.parts[0].sources[0]
  route(s.p, control, reed, 'shape', 1)
  route(s.p, control, reed, 'skew', 46)
  assert.equal(difference(play(s.p)().samples, reference), 0)
})

test('Triangle handles follow the rendered bend and skip overlapping pulse edges', () => {
  const { src } = layer({ shape: 1 })
  const handles = (fields) => {
    const tone = { ...src, ...fields }
    const { samples, span } = math.waveform({ tone, rate: 48000, key: null })
    return bends(samples, span, 0.36, tone).map((p) => p.x)
  }
  assert.deepEqual(handles({}), [0.25, 0.75])
  assert.deepEqual(handles({ pulseMix: 80, duty: 24 }), [0.25, 0.75])
  assert.deepEqual(handles({ pulseMix: 80, duty: 50 }), [])
  assert.deepEqual(handles({ shape: 2 }), [])

  const blend = { shape: 1.32, phase: 7, skew: 62, subTurns: 4, sub: 8 }
  const turns = handles(blend)
  assert.equal(turns.length, 4)
  for (const [i, x] of turns.entries()) {
    assert.ok(Math.abs(4 * x - i - 0.604) < 0.025)
  }
})

test('Subtracting a half-duty pulse from a saw cancels the odd harmonics', () => {
  const { src } = layer({ shape: 2 })
  const trace = (values) =>
    math.waveform({ tone: { ...src, ...values }, rate: 48000, key: 69 }).samples.slice()
  const higher = trace({ ratio: 2 })
  const cancelled = trace({ pulseMix: -100 })
  assert.ok(cancelled.every((v, i) => Math.abs(v - 0.5 * higher[i]) < 1e-6))

  // the added pulse keeps its own duty and phase while Wave and Warp move.
  const pulse = trace({ shape: 3, skew: 75, width: 38, unison: 5 })
  for (const shape of [0, 1, 1.7, 2.4, 3, 4]) {
    const base = { shape, skew: 19, width: 38, unison: 5 }
    const plain = trace(base)
    const mix = trace({ ...base, pulseMix: 80, duty: 73.25 })
    assert.ok(mix.every((v, i) => Math.abs(v - plain[i] + 0.4 * pulse[i]) < 1e-6))
  }
})

test('Older oscillators open dry and accept pulse and charge modulation', () => {
  const { p, src } = layer({ shape: 1.8, skew: 63, sub: 41 })
  const dry = play(p)(2048).samples
  delete src.pulseMix
  delete src.duty
  delete src.pulsePhase
  delete src.charge
  const opened = media.open(p).patch
  const wave = opened.parts[0].sources[0]
  assert.equal(wave.pulseMix, 0)
  assert.equal(wave.duty, 50)
  assert.equal(wave.pulsePhase, 0)
  assert.equal(wave.charge, 0)
  assert.deepEqual(play(opened)(2048).samples, dry)

  const move = addMod(opened, 'macro', 'Edge', { value: 100 })
  route(opened, move, wave, 'pulseMix', -73)
  route(opened, move, wave, 'duty', 28)
  route(opened, move, wave, 'pulsePhase', -91)
  Object.assign(src, { pulseMix: -73, duty: 78, pulsePhase: -91 })
  const mixed = play(p)(2048).samples
  assert.ok(difference(mixed, dry) > 0.01)
  assert.deepEqual(play(opened)(2048).samples, mixed)

  route(opened, move, wave, 'charge', 82)
  src.charge = 82
  const charged = play(p)(2048).samples
  assert.ok(difference(charged, mixed) > 0.01)
  assert.deepEqual(play(opened)(2048).samples, charged)
})

test('A peak and its routes follow compatible sources and survive a detour through noise', () => {
  const { p, src } = layer({ shape: 2 })
  const keys = ['peakRatio', 'peakGain', 'peakWidth']
  const dry = play(p)().samples
  for (const key of keys) delete src[key]
  const patch = media.open(p).patch
  const osc = patch.parts[0].sources[0]
  assert.deepEqual(play(patch)().samples, dry)

  const move = addMod(patch, 'macro', 'Lift', { value: 100 })
  Object.assign(osc, { peakRatio: 4, peakGain: -12, peakWidth: 0.3 })
  for (const key of keys) route(patch, move, osc, key, 2)
  const wet = play(patch)().samples
  assert.ok(difference(wet, dry) > 0.001)
  for (const kind of ['pulse', 'table']) {
    replace(patch, osc, kind)
    assert.deepEqual(
      keys.map((key) => osc[key]),
      [4, -12, 0.3]
    )
    assert.deepEqual(
      patch.links.map((link) => link.key),
      keys
    )
  }
  replace(patch, osc, 'noise')
  assert.equal(patch.links.length, 0)
  const saved = media.open(patch).patch
  replace(saved, saved.parts[0].sources[0], 'osc')
  assert.deepEqual(play(saved)().samples, wet)
})

test('The pulse tap follows both edges before level on every stack member', () => {
  const { p, src } = layer({
    shape: 1.6,
    charge: 69,
    waveSpan: 0.5,
    warpSpan: 18,
    unison: 6,
    stereo: 70,
    width: 42,
    duty: 21,
    pulsePhase: 65
  })
  const dry = play(p, src)(4096)
  const isolate = play(p, src, 'pulse')
  const heard = isolate(4096)
  src.pulseMix = -100
  const wet = play(p, src)(4096)
  for (const side of ['samples', 'right']) {
    assert.ok(heard[side].some((v) => Math.abs(v) > 0.1))
    assert.ok(heard[side].every((v, i) => Math.abs(v + wet[side][i] - dry[side][i]) < 1e-6))
  }

  src.pulseMix = 0
  heard.post({ type: 'listen', id: src.id })
  const original = play(p, src)(8192)
  assert.deepEqual(isolate(4096).samples.slice(-2048), original.samples.slice(-2048))
})

test('One pulse cycle shows both edges even when the width wraps across its boundary', () => {
  const { src } = layer({ phase: 75, duty: 25, pulseMix: 0, subTurns: 2 })
  for (const phase of [-180, -90, 0, 90, 135, 180]) {
    const tone = { ...src, pulsePhase: phase }
    const { samples, span } = math.waveform({ tone, rate: 48000, layer: 'pulse', key: null })
    const cycle = span / 2
    const left = cycle * (0.25 - phase / 360)
    const right = left + (cycle * tone.duty) / 100
    const sample = (i) => samples[(i + cycle) % cycle]
    assert.ok(sample(left - 4) > 0.2)
    assert.ok(sample(left + 4) < -0.7)
    assert.ok(sample(right - 4) < -0.7)
    assert.ok(sample(right + 4) > 0.2)
  }
})

test('Divide plays the lower wave before the blend without changing the stack', () => {
  const { p, src } = layer({ subTurns: 3, sub: 0, shape: 2, scatter: 0, stereo: 86 })
  for (const n of [1, 5]) {
    src.unison = n
    const context = play(p, src)
    const probe = play(p, src, 'divided')
    const heard = probe(4096)
    assert.ok(difference(context(4096).samples, heard.samples) > 0.1)

    // a clean divider below a saw and a free-standing sine at 1:3 agree.
    src.shape = 0
    src.ratio = 1 / 3
    const sine = play(p, src)(4096)
    assert.deepEqual(heard.samples, sine.samples)
    assert.deepEqual(heard.right, sine.right)
    src.ratio = 1
    src.shape = 2

    heard.post({ type: 'listen', id: src.id })
    const back = probe(4096)
    const expected = context(4096)
    assert.deepEqual(back.samples.slice(-2048), expected.samples.slice(-2048))
    assert.deepEqual(back.right.slice(-2048), expected.right.slice(-2048))
  }
})

test('A stack can reset, vary, resume or run through rests across host note ids', () => {
  function attacks(restart, id, unison, rest = 20487) {
    const { p, src } = layer({ restart, unison, shape: 0, phase: 6 })
    const playNote = play(p, src)
    const { samples, post } = playNote(2035)
    post({ type: 'off', id: 'hit' })
    playNote(rest)
    post({ type: 'on', key: 48, v: 109, id })
    return [samples, playNote(2035).samples]
  }
  for (const unison of [1, 4, 7]) {
    const [first, again] = attacks(0, 'new', unison)
    assert.equal(difference(first, again), 0)
    const [fresh, next] = attacks(1, 'other', unison)
    assert.ok(difference(first, fresh) > 0.01)
    assert.ok(difference(fresh, next) > 0.01)
    assert.equal(difference(next, attacks(1, 'hit', unison)[1]), 0)
    const [start, held] = attacks(2, 'new', unison)
    assert.equal(difference(first, start), 0)
    assert.ok(difference(start, held) > 0.01)
    assert.ok(difference(next, held) > 0.01)

    const afterRest = (mode) => attacks(mode, 'new', unison, 20573)[1]
    assert.equal(difference(again, afterRest(0)), 0)
    assert.equal(difference(next, afterRest(1)), 0)
    assert.equal(difference(held, afterRest(2)), 0)

    const [initial, running] = attacks(3, 'new', unison)
    assert.equal(difference(first, initial), 0)
    assert.ok(difference(running, held) > 0.01)
    assert.ok(difference(running, afterRest(3)) > 0.01)
  }
})
