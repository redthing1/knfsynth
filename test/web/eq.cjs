'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { measure } = require('./support/response.cjs')
const { difference, play } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert, route } = require('../../src/editor/model/compose.js')

function tone(shape = 1) {
  const p = build('Contours')
  const part = addPart(p, 'osc', 'Reed', '', { shape, level: 13 }, { a: 0.1, s: 100 })
  return { p, part }
}

function level(settings, hz, selected = 0) {
  return 20 * Math.log10(Math.hypot(...math.eqCurve(settings, [hz], 48000, selected)))
}

test('A flat EQ preserves the wave. Reversing Amount undoes both shelves and the bell.', () => {
  const { p, part } = tone()
  const dry = play(p)(9600).samples
  const settings = { gain1: 7, freq2: 1830, gain2: -11, width2: 0.25, gain3: 9 }
  const m = insert(p, part, 'eq', settings)
  m.depth = 0
  assert.deepEqual(play(p)(9600).samples, dry)
  m.depth = 100
  assert.ok(difference(play(p)(9600).samples, dry) > 0.004)
  insert(p, part, 'eq', { ...settings, depth: -100 })
  assert.ok(difference(play(p)(9600).samples, dry) < 1e-7)
})

test('The drawn shape predicts amplitude and phase, including narrow treble changes', () => {
  const settings = { kind: 'eq', gain1: 9, gain2: -12, freq2: 16000, width2: 0.12, gain3: 7 }
  for (const [hz, expected, band] of [
    [120, 4.5, 1],
    [16000, -12, 2],
    [6000, 3.5, 3]
  ])
    assert.ok(Math.abs(level(settings, hz, band) - expected) < 1e-5)
  const lower = settings.freq2 * 2 ** (-settings.width2 / 2)
  assert.ok(Math.abs(level(settings, lower, 2) + 6) < 0.0001)
  for (const rate of [44100, 96000]) {
    for (const f of [60, 980, 6000, 16000, 17500]) {
      const result = measure(settings, f, 0.00001, rate)
      assert.ok(result.error < 0.00005, f + ' Hz ' + JSON.stringify(result))
    }
  }
})

test('A band can be found by ear even with its gain flat, on a layer or across the mix', () => {
  for (const shared of [false, true]) {
    const { p, part } = tone(0)
    const m = insert(p, shared ? null : part, 'eq', { freq2: math.hz(48), width2: 0.5 })
    const peak = (band) => Math.max(...play(p, m, band)(16000).samples.slice(-8000))
    const centre = peak('band 2')
    assert.ok(centre > 0.01)
    assert.ok(Math.abs(peak('wet') - centre) < 0.0001)
    m.freq2 = 4000
    assert.ok(peak('band 2') < 0.03 * centre)
    assert.ok(peak('band 3') < 0.01 * centre)
    assert.ok(peak('band 1') > 0.5 * centre)
  }
})

test('The same control can bend several peaks without changing with the host buffer size', () => {
  const { p } = tone()
  const eq = insert(p, null, 'eq', { gain2: 14, width2: 0.15, shape1: 0 })
  route(p, 'wheel', eq, 'freq2', 32)
  route(p, 'wheel', eq, 'freq1', 16)
  route(p, 'wheel', eq, 'gain1', -11)
  function sweep(split) {
    const run = play(p)
    const { post } = run(1000)
    const out = []
    for (const value of [1, 0, 0.25, 0.7]) {
      post({ type: 'wheel', value })
      if (split) out.push(...run(59).samples, ...run(50).samples)
      out.push(...run(split ? 900 : 1009).samples)
    }
    return out
  }
  assert.deepEqual(sweep(true), sweep(false))
})
