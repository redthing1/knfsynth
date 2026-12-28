'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, route } = require('../../src/editor/model/compose.js')
const { Session } = require('../../src/editor/model/session.js')

const close = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' vs ' + expected)

test('width and centre can follow different pitches, including oscillator tuning', () => {
  const m = {
    kind: 'formant',
    ratio: 1.5,
    pitch: 12,
    centre: 8,
    bandwidth: 2,
    tracking: 0,
    widthTrack: 100
  }
  const c4 = math.hz(60)
  const pitch = math.tuned(m, c4 / 2)
  const fixed = math.formant(m, pitch, 48000)
  close(pitch, 1.5 * c4)
  close(fixed.centre, 8 * c4)
  close(fixed.bandwidth, 2 * pitch)

  Object.assign(m, { tracking: 100, widthTrack: 0 })
  const moving = math.formant(m, pitch, 48000)
  close(moving.centre, 8 * pitch)
  close(moving.bandwidth, 2 * c4)
})

test('the spectrum locates the upper band on low notes and preserves the fundamental at the top', () => {
  const m = { centre: 16, bandwidth: 4, core: 0, tracking: 0, widthTrack: 0 }
  const low = math.formant(m, 1.75, 48000)
  assert.ok(low.first > 1000 && low.stride > 1 && low.levels.length <= 512)
  const peak = low.levels.indexOf(Math.max(...low.levels))
  const hz = (low.first + low.stride * peak) * low.hz
  assert.ok(Math.abs(hz - low.centre) < low.hz * low.stride)

  const high = math.formant(m, 5800, 48000)
  close(high.centre, high.hz)
  assert.ok(high.fundamental > 0.7)
  assert.ok(high.levels.every((v) => v < 0.01))
})

test('Hz entry refers to middle C for both band controls and their modulation depths', () => {
  const p = build('Range')
  const m = addPart(p, 'formant').sources[0]
  const link = route(p, 'pressure', m, 'centre', 3)
  const s = new Session(p)
  for (const [node, key, hz] of [
    [m, 'centre', 900],
    [m, 'bandwidth', 150],
    [link, 'amount', -340]
  ]) {
    const dial = s.param(node, key)
    close(dial.parse(hz + ' Hz') * math.hz(60), hz)
    close(dial.parse('2.5 ×'), 2.5)
  }
})
