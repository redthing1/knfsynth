'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addMod, route, processResponse } = require('../../src/editor/model/compose.js')
const { validate } = require('../../src/editor/model/material.js')
const { fields, triggerMode } = require('../../src/knf/patch/catalog.js')
const { math } = require('./setup.cjs')
const { play } = require('./support/stereo.cjs')

function tone() {
  const p = build('Motion')
  p.seq.bpm = 120
  const [source] = addPart(p, 'osc', 'Tone', '', { shape: 0 }, { s: 100 }).sources
  function on(kind, input, options) {
    const m = addMod(p, kind, undefined, options)
    route(p, input, m, 'level')
    route(p, m, source, 'level', -12)
    return m
  }
  return { p, source, on }
}

function close(x, y) {
  assert.ok(Math.abs(x - y) < 1e-5, x + ' vs ' + y)
}

test('Smooth follows the channel once through a chord and forks on finger pressure', () => {
  const { p, on } = tone()
  const settings = { a: 100, r: 200 }
  const wheel = on('slew', 'wheel', settings)
  const pressure = on('slew', 'pressure', settings)
  const velocity = on('slew', 'velocity', settings)
  const run = play(p)
  const { post } = run(64)
  post({ type: 'wheel', value: 1 })
  post({ type: 'pressure', value: 1 })
  close(run(4800).info().x[wheel.id], 0.9)
  post({ type: 'on', id: 'two', key: 64, v: 45 })
  const x = run(4800).info().x
  close(x[wheel.id], 0.99)
  close(x[pressure.id], 0.99)
  close(x[velocity.id], (45 / 127) * 0.9)
  post({ type: 'keyPressure', id: 'two', value: 0 })
  const y = run(9600).info().x
  close(y[wheel.id], 0.9999)
  close(y[pressure.id], 0.099)
})

test('A delayed part starts the same smoothed attack at its own onset', () => {
  const { p } = tone()
  addPart(p, 'osc', 'Late', '', { shape: 0 }, { s: 100, wait: 64 })
  const attack = addMod(p, 'env', 'Attack', { clock: 1, a: 100, d: 130, s: 80 })
  const m = addMod(p, 'slew', 'Soft', { a: 36 })
  route(p, attack, m, 'level')
  for (const b of p.parts) route(p, m, b.sources[0], 'pitch', 24)
  const run = play(p)
  const { info, post } = run(3072)
  const pitch = (b) => info().controls[b.sources[0].id][fields.osc.indexOf('pitch')]
  const [first, late] = p.parts
  const start = pitch(first)
  assert.ok(start > 10)
  run(3072)
  close(pitch(late), start)
  assert.ok(pitch(first) > start + 9)
  post({ type: 'panel', changes: [{ id: attack.id, key: 'clock', value: 0, scope: '' }] })
  run(128)
  close(pitch(first), pitch(late))
})

test('Hold follows eighths across graph edits, or catches a fresh value at each strike', () => {
  const { p, on } = tone()
  const beat = on('hold', 'wheel')
  const key = on('hold', 'wheel', { clock: 2 })
  const run = play(p)
  const { post } = run(64)
  post({ type: 'wheel', value: 0.75 })
  post({ type: 'on', id: 'two', key: 63, v: 112 })
  const x = run(11840).info().x
  close(x[beat.id], 0)
  close(x[key.id], 0.75)
  close(run(192).info().x[beat.id], 0.75)
  post({ type: 'wheel', value: 0.25 })
  p.mods.reverse()
  post({ type: 'program', patch: p })
  close(run(11328).info().x[beat.id], 0.75)
  const y = run(1024).info().x
  close(y[beat.id], 0.25)
  close(y[key.id], 0.75)
})

test('The trigger must fall clear of its threshold before it can catch another value', () => {
  const { p, on } = tone()
  const m = on('hold', 'wheel', { clock: 1, threshold: 50 })
  route(p, 'pressure', m, 'trigger')
  assert.equal(route(p, addMod(p, 'macro', 'Catch', { value: 0 }), m, 'trigger').amount, 100)
  const run = play(p)
  const { post } = run(64)
  function step(trigger, wheel, expected) {
    post({ type: 'pressure', value: trigger })
    post({ type: 'wheel', value: wheel })
    close(run(128).info().x[m.id], expected)
  }
  step(0.48, 0.2, 0)
  step(0.5, 0.4, 0.4)
  step(0.49, 0.6, 0.4)
  step(0.7, 0.6, 0.4)
  step(0.39, 0.8, 0.4)
  step(0.51, 0.9, 0.9)
  assert.throws(() => route(p, m, m, 'trigger'), /itself/)
})

function shot(p, input, settings = {}) {
  const m = addMod(p, 'contour', 'Flick', { mode: triggerMode, time: 200, ...settings })
  m.line.held = [
    { at: 0, level: 1 },
    { at: 1, level: 0 }
  ]
  m.line.loop = 0
  route(p, input, m, 'seek')
  return m
}

test('A trigger starts the drawing once, ignoring second peaks even if they outlast Gap', () => {
  const { p, source, on } = tone()
  const m = shot(p, 'pressure')
  const hold = on('hold', 'wheel', { clock: 1, gap: m.gap })
  route(p, 'pressure', hold, 'trigger')
  route(p, m, source, 'pitch', 12)
  const run = play(p)
  const { post, info } = run(128)
  assert.equal(info().x[m.id], 0)
  assert.equal(info().cursor[m.id], undefined)
  function hit(trigger, wheel, frames, expected, caught) {
    post({ type: 'pressure', value: trigger })
    post({ type: 'wheel', value: wheel })
    const { x, cursor } = run(frames).info()
    close(x[hold.id], caught)
    assert.ok(Math.abs(x[m.id] - expected) < 0.01, x[m.id] + ' vs ' + expected)
    close(cursor[m.id], 1 - x[m.id])
  }
  hit(0.25, 0.1, 960, 0.9, 0.1)
  hit(0.1, 0.3, 960, 0.8, 0.1)
  post({ type: 'on', id: 'second', key: 55, v: 96 })
  hit(0.5, 0.4, 2880, 0.5, 0.1)
  hit(0.24, 0.5, 960, 0.4, 0.1)
  hit(0.6, 0.7, 4800, 0, 0.1)
  hit(0, 0.8, 960, 0, 0.1)
  hit(0.6, 0.9, 1920, 0.8, 0.9)
})

test('A short peak reaches both trigger meters even when it ends between screen refreshes', () => {
  const { p, source, on } = tone()
  const m = shot(p, 'pressure')
  route(p, m, source, 'pitch', 12)
  const hold = on('hold', 'wheel', { clock: 1 })
  route(p, 'pressure', hold, 'trigger')
  const run = play(p)
  const { post, info } = run(128)
  post({ type: 'pressure', value: 0.5 })
  run(128)
  post({ type: 'pressure', value: 0 })
  run(1024)
  const { levels } = info()
  for (const id of [m.id, hold.id]) assert.deepEqual(levels[id], { input: 0.5, output: 1 })
  run(128)
  assert.deepEqual(info().levels[m.id], { input: 0, output: 0 })
})

test('Triggered drawings keep tempo and restart separately on delayed part attacks', () => {
  const { p } = tone()
  p.seq.bpm = 60
  const late = addPart(p, 'osc', 'Late', '', { shape: 0 }, { s: 100, wait: 100 })
  const attack = addMod(p, 'env', 'Attack', { clock: 1, a: 1, s: 100 })
  const m = shot(p, attack, { sync: 1 })
  for (const b of p.parts) route(p, m, b.sources[0], 'pitch', 12)
  const run = play(p)
  const { info } = run(9600)
  const pitch = (b) => info().controls[b.sources[0].id][fields.osc.indexOf('pitch')]
  assert.ok(Math.abs(pitch(p.parts[0]) - 6) < 0.1)
  assert.ok(Math.abs(pitch(late) - 9) < 0.1)
})

test('Turning a signed movement into steps preserves the destination and its depth source', () => {
  const { p, source } = tone()
  const lfo = addMod(p, 'lfo')
  const link = route(p, lfo, source, 'level', -42, 'velocity', { scale: 2, curve: 45 })
  const hold = processResponse(p, link, 'hold')
  const slew = processResponse(p, link, 'slew')
  assert.equal(link.from, slew.id)
  assert.equal(link.via, 'velocity')
  assert.equal(link.amount, -42)
  assert.equal(link.curve, 45)
  assert.equal(link.scale, 1)
  assert.equal(hold.level, 50)
  const feed = p.links.find((l) => l.to === hold.id)
  assert.equal(feed.amount, -50)
  assert.equal(feed.scale, 0)
  validate(p)

  const whole = play(p)(18560).samples
  const run = play(p)
  let i = 0
  for (let n = 1; i < whole.length; n = (n * 7) % 163) {
    const end = Math.min(i + n, whole.length)
    assert.deepEqual(run(end - i).samples, whole.subarray(i, end))
    i = end
  }
})

test('The preview uses the same times and divisions as the played sound', () => {
  const { p } = tone()
  const slew = addMod(p, 'slew', 'Soft', { a: 125, r: 250 })
  const curve = math.follow(slew, 1)
  const start = curve.input.findIndex((x) => x > 0)
  close(curve.output[start + 31], 0.9 * 0.85)
  close(curve.output[191], curve.output[127] * 0.1)
  const hold = addMod(p, 'hold')
  const steps = math.follow(hold, 1, 120)
  for (let i = 0; i < steps.output.length; i++)
    close(steps.output[i], steps.input[64 * Math.floor(i / 64)])
  const swung = math.follow({ ...hold, swing: 25 }, 1, 120)
  for (const [start, end] of [[0, 80], [80, 128], [128, 208], [208, 256]])
    for (let i = start; i < end; i++) close(swung.output[i], swung.input[start])
})
