'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { engine, math } = require('./setup.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addSource, route, addMod } = require('../../src/editor/model/compose.js')
const { defs } = require('../../src/knf/patch/catalog.js')

const rate = 48000
function playback(patch) {
  const { message, render, info } = engine(rate)
  message({ type: 'program', patch, restart: true })
  return {
    info,
    sync: (bpm, increment = 0, playing = true) =>
      message({ type: 'transport', bpm, increment, playing }),
    play: () => message({ type: 'on', id: 'a', key: 60, v: 110 }),
    loop: (play) => message({ type: 'loop', play }),
    run(frames) {
      const left = new Float32Array(frames)
      const right = new Float32Array(frames)
      render(left, right)
      return [left, right]
    }
  }
}

test('a held spectrum and noise field integrate the same beats through a ramp and a jump', () => {
  const p = build('Swell')
  const settings = { sync: 1, clock: 1, time: 375 }
  const b = addPart(p, 'bank', 'Bloom', '', settings)
  const field = addSource(p, b, 'field', settings)
  const free = addSource(p, b, 'field', { ...settings, sync: 0 })

  const sound = playback(p)
  sound.sync(72, 48 / (rate / 4 - 1))
  sound.play()
  const check = (beats, seconds) => {
    const { cursor } = sound.info()
    const position = (beats / 0.75) % 1
    for (const source of [b.sources[0], field])
      assert.ok(Math.abs(cursor[source.id] - position) < 1e-9, cursor[source.id])
    assert.ok(Math.abs(cursor[free.id] - ((seconds / 0.375) % 1)) < 1e-9)
  }
  // first segment averages 96 bpm. the host can cut across any control block.
  sound.run(491)
  sound.run(rate / 4 - 491)
  check(0.4, 0.25)
  sound.sync(90)
  sound.run(rate / 3)
  check(0.9, 0.25 + 1 / 3)
  assert.equal(sound.info().hostBpm, 90)
})

test('the stopped host sets live tempo. a local preview takes its own clock', () => {
  const p = build('Pace')
  p.seq.bpm = 90
  const b = addPart(p, 'field', 'Air', '', { clock: 1, sync: 1, time: 500 })
  const sound = playback(p)
  sound.sync(108, 0, false)
  sound.play()
  const pos = () => sound.info().cursor[b.sources[0].id]
  sound.run(rate / 5)
  assert.ok(Math.abs(pos() - 0.36) < 1e-9)
  sound.loop(true)
  sound.run(rate / 5)
  assert.equal(sound.info().hostBpm, 0)
  assert.ok(Math.abs(pos() - 0.66) < 1e-9)
  sound.loop(false)
  assert.equal(sound.info().hostBpm, 108)
})

test('a macro stretches a synced one-shot before part duration. loops keep the pulse', () => {
  const p = build('Stretch')
  const b = addPart(p, 'field', 'Air', '', { sync: 1, time: 250 }, { duration: 150 })
  const loop = addSource(p, b, 'bank', { sync: 1, time: 375, clock: 1 })
  const stretch = addMod(p, 'macro', 'Stretch', { value: 50 })
  route(p, stretch, b.sources[0], 'time', 250)
  const sound = playback(p)
  sound.sync(90)
  sound.play()
  sound.run(rate / 4)
  const { cursor } = sound.info()
  assert.ok(Math.abs(cursor[loop.id] - 0.5) < 1e-9)
  assert.ok(Math.abs(cursor[b.sources[0].id] - 1 / 3) < 1e-9)
})

test('the echo ruler predicts both arrivals, even at the end of delay memory', () => {
  const p = build('Taps')
  addPart(p, 'osc', 'Strike', '', {}, { a: 1, d: 30, s: 0, send: 100 })
  for (const [bpm, time, sync, spread, l, r] of [
    [90, 375, 1, 100, 0.5, 0.8],
    [90, 375, 0, 0, 0.375, 0.375],
    [60, 750, 1, 100, 1.5, 2],
    [32, 1000, 1, -100, 2, 1.5]
  ]) {
    Object.assign(p.echo, { time, sync, spread, level: 0, feedback: 0 })
    const sound = playback(p)
    sound.sync(bpm)
    sound.play()
    const audio = sound.run(Math.round((Math.max(l, r) + 0.06) * rate))
    const plot = math.echo(p.echo, bpm)
    for (const [side, delay] of [l, r].entries()) {
      const at = Math.round(delay * rate)
      assert.ok(Math.abs(plot[side] - delay) < 1e-10)
      assert.ok(audio[side].subarray(rate / 10, at - 1).every((v) => v === 0))
      assert.ok(audio[side].subarray(at, at + 480).some((v) => Math.abs(v) > 0.00001))
    }
  }
})

test('beat LFO reads dotted and triplet periods without renumbering old patches', () => {
  const p = build('Tremolo')
  p.seq.bpm = 90
  const lfo = addMod(p, 'lfo', 'Wander', { clock: 3 })
  const labels = defs.lfo.division.options
  assert.equal(labels[2], '1/4')
  for (const [division, beats] of [
    [0, 0.25],
    [6, 16],
    [labels.indexOf('1/8.'), 0.75],
    [labels.indexOf('1/8T'), 1 / 3]
  ]) {
    lfo.division = division
    assert.ok(Math.abs(math.duration(p, lfo) - (beats * 60) / 90) < 1e-10)
  }
})
