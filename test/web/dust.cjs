'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { host } = require('./support/host.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addSource } = require('../../src/editor/model/compose.js')
const { addWire } = require('../../src/editor/model/oscillators.js')
const { media } = require('../../src/editor/model/material.js')

test('the live cursor crosses each drawn impact, even with irregular gaps', () => {
  const p = build('Beads')
  const [m] = addPart(p, 'dust', '', '', { rate: 31, scatter: 98 }).sources
  const impacts = math.dustImpacts(m, 0, 64).impacts.slice()
  const a = host(p)
  a.on()
  let index = 0
  let elapsed = 0
  for (let i = 0; i < 100; ++i) {
    a.run(10)
    elapsed += m.rate * 0.01
    while (elapsed >= impacts[index + 1]) {
      elapsed -= impacts[index + 1]
      index += 2
    }
    const position = index / 2 + elapsed / impacts[index + 1]
    assert.ok(Math.abs(a.info().cursor[m.id] - position) < 1e-5)
  }
  assert.deepEqual(math.dustImpacts(m, 12, 10).impacts, impacts.slice(24, 44))
  m.size = 4
  assert.deepEqual(math.dustImpacts(m, 0, 64).impacts, impacts)
  m.seed++
  assert.notDeepEqual(math.dustImpacts(m, 0, 64).impacts, impacts)
})

test('the beat grid follows the same scattered hits when the display scrolls', () => {
  const p = build('Clock')
  const [m] = addPart(p, 'dust', '', '', { sync: 1, rate: 12, scatter: 93, seed: 41 }).sources
  const all = math.dustImpacts(m, 0, 180).impacts.slice()
  let at = 0
  for (let hit = 0; hit < 160; ++hit) {
    if (hit % 11 === 0) {
      const { impacts, offset } = math.dustImpacts(m, hit, 16)
      assert.deepEqual(impacts, all.slice(2 * hit, 2 * (hit + 16)))
      assert.ok(Math.abs(at - hit - offset) < 1e-10)
    }
    at += all[2 * hit + 1]
  }
})

test('a stream of impacts drives an oscillator before its direct level', () => {
  const p = build('Rasp')
  const part = addPart(p, 'osc', '', '', { shape: 0 })
  const [tone] = part.sources
  const dust = addSource(p, part, 'dust', { rate: 153, level: 0 })
  const wire = addWire(p, part, dust, tone, { depth: 55 })
  const hear = () => {
    const a = host(media.open(media.pack(p)).patch)
    a.on(60)
    return a.run(250)
  }
  const trace = () =>
    math.waveform({ tone, rate: 48000, inputs: [dust, wire], key: 60, periods: 4 }).samples.slice()
  const playing = hear()
  const shape = trace()
  wire.on = 0
  assert.notDeepEqual(hear(), playing)
  assert.notDeepEqual(trace(), shape)
  wire.on = 1
  assert.deepEqual(hear(), playing)
})

test('a synced input lands on the same sample in playback, the scope and a capture', () => {
  const p = build('Beats')
  const part = addPart(p, 'osc', '', '', { shape: 0 })
  const [tone] = part.sources
  const dust = addSource(p, part, 'dust', { rate: 50, sync: 1, scatter: 0, level: 0 })
  const wire = addWire(p, part, dust, tone, { depth: 55 })
  const rate = 44100
  function play(bpm) {
    const player = host(p, rate)
    player.post({ type: 'transport', bpm, playing: false })
    player.on(60)
    const frame = { tone, rate, bpm, key: 60, inputs: [dust, wire], periods: 12 }
    return [player.run(50), math.waveform(frame).samples.slice(), math.captureWave(frame).samples]
  }
  const slower = play(60)
  for (const bpm of [90, 150, 180]) {
    const second = Math.floor((rate * 120) / (dust.rate * bpm))
    play(bpm).forEach((signal, i) => {
      assert.equal(
        signal.findIndex((y, j) => y !== slower[i][j]),
        second
      )
    })
  }
})
