'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { engine, math } = require('./setup.cjs')
const { build } = require('../../src/editor/model/create.js')
const { Session } = require('../../src/editor/model/session.js')
const { timeChoices, scaledTime } = require('../../src/editor/model/timing.js')
const { addPart, addSource, route, addMod, addPad } = require('../../src/editor/model/compose.js')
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

test('changing time units, undo and signed travel modulation all use the chosen clock', () => {
  const patch = build('Curve')
  const layer = addPart(patch, 'bank', 'Ring', '', { time: 250 })
  route(patch, 'pressure', layer.sources[0], 'time', -125)
  const changes = []
  const s = new Session(patch, (type, details) => {
    if (type === 'structure') changes.push(details.edits)
  })
  const ring = () => s.p.parts[0].sources[0]
  const choose = (name, bpm) => {
    const { choices, apply } = timeChoices(s, ring(), bpm)
    apply(choices.findIndex((c) => c.name === name))
  }
  assert.equal(s.param(ring(), 'time').format(), '250 ms')
  choose('Beats', 90)
  assert.equal(changes.length, 1)
  assert.deepEqual(changes[0].map((c) => c.key).sort(), ['sync', 'time'])
  assert.equal(s.param(ring(), 'time').format(), '1/16.')
  assert.ok(Math.abs(scaledTime(s, ring(), 'time', 90) * ring().time - 250) < 1e-9)
  assert.equal(s.param(s.p.links[0], 'amount').format(), '−1/16')
  assert.ok(Math.abs(s.param(s.p.links[0], 'amount').parse('−1/8t') + 500 / 3) < 1e-9)
  const duration = s.param(ring(), 'time')
  assert.equal(duration.parse('1/8.'), 375)
  assert.equal(duration.parse('0,7 beats'), 350)
  assert.ok(Number.isNaN(duration.parse('1/0')))
  choose('1/8.', 90)
  choose('Milliseconds', 100)
  assert.equal(s.param(ring(), 'time').format(), '450 ms')
  s.undo()
  assert.equal(s.param(ring(), 'time').format(), '1/8.')
  s.undo()
  s.undo()
  assert.deepEqual(s.p, patch)
})

test('a beat division can belong to a single stroke, with no change to its partner', () => {
  const patch = build('Hits', 'Drum')
  const pad = addPad(patch, 'Knock', 42)
  addPart(patch, 'field', 'Tail', pad.id, { time: 70 })
  const s = new Session(patch)
  s.select(pad.id, 'B')
  const air = s.group[0].sources[0]
  const { choices, apply } = timeChoices(s, air, 100)
  apply(choices.findIndex((c) => c.name === '1/8T'))
  assert.equal(s.param(air, 'time').format(), '1/8T')
  assert.equal(s.val(air, 'sync'), 1)
  s.select(pad.id, 'A')
  assert.equal(s.param(air, 'time').format(), '70 ms')
  assert.equal(s.val(air, 'sync'), 0)
  s.undo()
  assert.deepEqual(s.p.local, {})
})

test('the menu and arrow keys step by length while saved divisions keep their values', () => {
  const patch = build('Sweep')
  addPart(patch)
  addMod(patch, 'lfo', 'Beat', { clock: 3, division: 2 })
  const s = new Session(patch)
  const param = s.param(s.p.mods[0], 'division')
  assert.equal(param.format(), '1/4')
  param.nudge(-1)
  assert.equal(param.format(), '1/8.')
  param.nudge(1)
  assert.equal(param.value, 2)
})
