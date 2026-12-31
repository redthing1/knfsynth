'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { host } = require('./support/host.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addSource, addPad, addMod, route } = require('../../src/editor/model/compose.js')
const { addWire } = require('../../src/editor/model/oscillators.js')
const { media } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')
const { dustRun, dustTaps, keepDust } = require('../../src/editor/model/dust.js')
const { read, write } = require('../../src/editor/model/patch.js')
const {
  grainRead,
  hitLaunch,
  hitClocks,
  limits,
  referenceBpm
} = require('../../src/knf/patch/catalog.js')

test('A run of Dust keeps the original gaps and strengths even when it starts partway through', () => {
  const p = build('Spill')
  const [dust] = addPart(p, 'dust', '', '', { rate: 12, scatter: 71, seed: 93 }).sources
  for (const sync of [0, 1]) {
    dust.sync = sync
    const bpm = 91
    const hits = math.dustImpacts(dust, 0, 65).impacts.slice()
    const period = (1000 / dust.rate) * (sync ? referenceBpm / bpm : 1)
    const contacts = dustTaps(dust, bpm, 51, 11)
    assert.equal(contacts.length, 11)
    let at = 0
    for (const [i, tap] of contacts.entries()) {
      assert.ok(Math.abs(tap.at - at) < 1e-8)
      assert.equal(tap.level, 100 * hits[2 * (i + 51)])
      at += period * hits[2 * (i + 51) + 1]
    }
  }
  Object.assign(dust, { sync: 0, scatter: 0, rate: 0.5 })
  const slow = dustTaps(dust, 120)
  assert.equal(slow.length, 2)
  assert.equal(slow[1].at, 2000)
  // A player can keep counting beyond the two-second Contact drawing.
  const roll = dustRun(dust, 120, 0, 16)
  assert.equal(roll[1].at, slow[1].at)
  assert.equal(roll[15].at, 30000)
  dust.rate = 640
  assert.equal(dustTaps(dust, 120).length, limits.contacts)
})

test('Move the same player into Contact with its wires, grains and hit response intact', () => {
  const p = build('Stems')
  const b = addPart(p, 'dust', '', '', { rate: 8, scatter: 0, level: 0 })
  const [dust] = b.sources
  b.amp.duration = 125
  const tone = addSource(p, b, 'osc')
  const take = addSource(p, b, 'take', { clock: grainRead, gate: hitLaunch, triggerFrom: dust.id })
  addWire(p, b, dust, tone, { depth: 45 })
  const held = addMod(p, 'hold', 'Force', {
    clock: hitClocks.hold.value,
    input: 1,
    triggerFrom: dust.id
  })
  route(p, held, tone, 'pitch', 7)
  route(p, 'wheel', dust, 'scatter', 72)
  const s = new Session(p)
  const before = structuredClone(s.p)
  const trial = keepDust(s, s.byId.get(dust.id), { count: 7 })
  const heard = trial.hear()
  assert.deepEqual(s.p, before)
  const hand = trial.commit()
  assert.deepEqual(s.p, heard.patch)
  assert.equal(hand.contacts.length, 7)
  assert.equal(hand.stretch, 0.8)
  assert.equal(hand.spacing, 1)
  assert.equal(hand.contacts[6].at, 750)
  assert.equal(hand.level, 0)
  assert.equal(s.byId.get(take.id).triggerFrom, hand.id)
  assert.equal(s.byId.get(held.id).triggerFrom, hand.id)
  assert.equal(hand.variants.dust.parked[0].key, 'scatter')
  assert.deepEqual(s.p.parts[0].wires, b.wires)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('Keep the two strokes of a drum and edit just one on a second pass', () => {
  const p = build('Pebbles', 'Drum')
  const pad = addPad(p, 'Clap', 46)
  const b = addPart(p, 'dust', '', pad.id, { rate: 10, scatter: 0 })
  const [m] = b.sources
  const B = pad.id + 'B'
  write(p, m, 'rate', 20, B)
  write(p, b.amp, 'duration', 200, B)
  const s = new Session(p)
  s.select(pad.id, 'B')
  const swap = (count) => keepDust(s, s.byId.get(m.id), { count }).commit()
  const hand = swap(4)
  assert.equal(hand.contacts[1].at, 100)
  assert.equal(read(s.p, hand, 'contacts', B)[1].at, 50)
  assert.equal(read(s.p, hand, 'stretch', B), 0.5)
  assert.ok(!s.p.local[pad.id + 'A'])
  s.swapModule(hand, 'dust')
  assert.equal(s.val(s.byId.get(m.id), 'rate'), 20)
  const second = swap(3)
  assert.equal(s.val(second, 'contacts').length, 3)
  assert.equal(second.contacts.length, 4)
})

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
