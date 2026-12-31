'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { host } = require('./support/host.cjs')
const { amplitude, rate } = require('./support/overlap.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart } = require('../../src/editor/model/compose.js')
const { media } = require('../../src/editor/model/material.js')
const { grainRead } = require('../../src/knf/patch/catalog.js')

function take(data, options, sr = rate) {
  const p = build('Playback')
  const id = media.fromSamples(data, sr, 'Tone')
  addPart(
    p,
    'take',
    'Cut',
    '',
    { asset: { id }, root: 60, fade: 0, clock: 1, ...options },
    { a: 0.1, d: 1, s: 100 }
  )
  return p
}

function play(p, key) {
  const a = host(p)
  a.on(key)
  return a.render(rate)[0]
}

test('a pitched cut rejects frequencies above the new Nyquist limit', () => {
  const tones = Float32Array.from({ length: 6000 }, (_, i) => {
    const x = (2 * Math.PI * i) / 48
    return 0.3 * (Math.sin(x) + Math.sin(20 * x))
  })
  const dry = play(take(tones), 60)
  const level = amplitude(dry, 1000)
  assert.ok(level > 0.01 && Math.abs(amplitude(dry, 20000) - level) < 1e-5)
  for (const [key, options, sr] of [
    [72, {}],
    [72, { start: 100, end: 0 }],
    [72, { clock: grainRead, speed: 2, size: 80, density: 4, seek: 0, spray: 0 }],
    [60, {}, 2 * rate]
  ]) {
    const x = play(take(tones, options, sr), key)
    assert.ok(Math.abs(amplitude(x, 2000) / level - 1) < 0.001)
    assert.ok(amplitude(x, 8000) < level * 0.001)
  }
  const lower = play(take(tones), 48)
  assert.ok(amplitude(lower, 10000) > 0.95 * level)
  assert.ok(amplitude(lower, 14000) < 0.04 * level)
})

test('no playback filter reaches past either edge of a trimmed hit', () => {
  const data = new Float32Array(401).fill(0.8)
  data.fill(0, 100, 301)
  for (const clock of [0, 1, 2, grainRead]) {
    for (const [start, end] of [[25, 75], [75, 25]]) {
      const p = take(data, { clock, start, end, speed: 1 })
      assert.ok(play(p, 79).every((x) => x === 0))
    }
  }
})

test('a recording and active grains follow the same smooth or snapped slide as a key', () => {
  const tone = Float32Array.from({ length: 4800 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * i) / 48))
  for (const clock of [1, grainRead]) {
    for (const [track, snap] of [[100, 100], [50, 0], [0, 100]]) {
      const p = take(tone, { clock, track, speed: 1, density: 2, size: 240, seek: 0, spray: 0 })
      Object.assign(p.main, { mode: 2, glide: 25, glideSnap: snap })
      const a = host(p)
      a.on(60)
      const level = Math.max(...a.render(960)[0])
      a.on(84, 'b')
      const [x] = a.render(1200, 47)
      let phase = 0, error = 0
      for (const [i, sample] of x.entries()) {
        error = Math.max(error, Math.abs(sample / level - Math.sin(2 * Math.PI * phase)))
        const key = math.glideKey((i + 0.5) / x.length, 24, snap)
        phase += 2 ** ((key * track) / 1200) / 48
      }
      assert.ok(error < 0.001, `clock ${clock} track ${track} snap ${snap} error ${error}`)
    }
  }
})
