'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { host } = require('./support/host.cjs')
const { addPart, addMod, route } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { traceLfo } = require('../../src/editor/model/lfo.js')
const { media } = require('../../src/editor/model/material.js')
const { lfoClocks, lfoShapes } = require('../../src/knf/patch/catalog.js')

const shape = (kind) => Object.keys(lfoShapes).indexOf(kind)
const timing = (name) => Object.keys(lfoClocks).indexOf(name)
const close = (a, b, margin = 1e-7) => assert.ok(Math.abs(a - b) < margin, a + ' vs ' + b)

function tone(clock, type = 'drift') {
  const patch = build('Pulse')
  const part = addPart(patch, 'osc', 'Edge', '', { width: 0, pulseMix: -80, duty: 42 })
  const m = addMod(patch, 'lfo', 'Wind', {
    clock: timing(clock),
    type: shape(type),
    seed: 7,
    rate: 1.4
  })
  route(patch, m, part.sources[0], 'duty', 21)
  const audio = host(patch)
  const position = () => audio.info().cursor[m.id]
  const value = () => audio.info().x[m.id]
  return { patch, m, audio, position, value }
}

test('a drift visits the same knots as a stepped sequence in either direction from beat zero', () => {
  const { m, patch } = tone('song')
  const steps = { ...m, type: shape('random') }
  for (const skew of [-100, 0, 100]) {
    m.bend = skew
    for (let i = -8; i <= 8; i++) {
      const a = math.lfo(steps, i)
      const b = math.lfo(steps, i + 1)
      close(math.lfo(m, i), a)
      close(math.lfo(m, i + 1e-6), a)
      close(math.lfo(m, i - 1e-6), a)
      for (let j = 1; j < 20; j++) {
        const y = math.lfo(m, i + j / 20)
        assert.ok(y >= Math.min(a, b) && y <= Math.max(a, b))
        if (!skew && j === 10) close(y, (a + b) / 2)
      }
    }
  }
  const zero = math.lfo({ ...m, seed: 0 }, 0.6)
  assert.notEqual(zero, math.lfo(m, 0.6))
  delete m.seed
  const opened = media.open(patch).patch.mods[0]
  assert.equal(opened.seed, 0)
  close(math.lfo(opened, 0.6), zero)
})

test('the drawing shows several steps with vertical jumps in the same window as Drift', () => {
  const { m } = tone('free', 'random')
  m.phase = 27
  const points = []
  traceLfo(m, (x, y) => points.push([x, y]), -2)
  assert.equal(points.length, 14)
  for (let i = 1; i < points.length - 1; i += 2) {
    close(points[i][0], points[i + 1][0])
    close(points[i][1], points[i - 1][1])
    close(points[i + 1][1], math.lfo(m, -2 + points[i][0] * 6 + 1e-6))
  }
  m.type = shape('drift')
  traceLfo(m, (x, y) => close(y, math.lfo(m, -2 + 6 * x)), -2)
})

test('Voice follows independent free clocks and reuses a released finger without moving the others', () => {
  for (const type of ['drift', 'sine']) {
    const free = tone('free', type)
    const voices = tone('voice', type)
    const pair = [free, voices]
    for (const { audio } of pair) {
      audio.on(52)
      audio.run(1100)
    }
    close(free.value(), voices.value())
    for (const { audio } of pair) {
      audio.on(57, 'b')
      audio.run(45)
    }
    close(voices.value(), math.lfo(voices.m, voices.position()))
    assert.ok(Math.abs(free.value() - voices.value()) > 0.01)
    for (const { audio } of pair) {
      audio.off()
      audio.run(10)
      audio.on(60, 'c')
      audio.run(32)
    }
    close(free.value(), voices.value())
  }
})

test('a negative pre-roll and a held strike point at the actual part of the path', () => {
  for (const clock of ['song', 'strike']) {
    const { audio, m, value, position } = tone(clock)
    audio.post({ type: 'transport', beat: -3, seconds: -3.8, bpm: 82, playing: true })
    audio.on()
    audio.run(72)
    if (clock === 'song') assert.ok(position() < -1)
    const first = position()
    close(value(), math.lfo(m, first))
    audio.run(852)
    if (clock === 'strike') close(first, position())
    else assert.ok(position() - first > 1)
    close(value(), math.lfo(m, position()))
  }
})

test('changing speed keeps the current turn across notes, host blocks and a reordered graph', () => {
  for (const clock of ['free', 'restart', 'voice']) {
    function change(block) {
      const { patch, m, audio, position, value } = tone(clock)
      audio.on(48)
      audio.render(48000, block)
      audio.on(52, 'second')
      audio.render(67710, block)
      const start = position()
      m.rate = 2.75
      audio.change(m, 'rate', m.rate)
      audio.render(96, block)
      close(position(), start + m.rate * 0.002, 0.004)

      const shape = addMod(patch, 'lfo', 'New')
      patch.mods.reverse()
      audio.post({ type: 'program', patch })
      audio.render(24000, block)
      close(position(), start + m.rate * 0.502, 0.005)
      close(value(), math.lfo(m, position()))
      close(audio.info().x[shape.id], math.lfo(shape, audio.info().cursor[shape.id]))

      audio.post({ type: 'program', patch, restart: true })
      audio.on(48)
      audio.render(4800, block)
      close(position(), 0.1 * m.rate, 0.003)
      return start
    }
    close(change(128), change(67))
  }
})

test('only independently moving keys add points and lifting a key removes just its point', () => {
  for (const clock of ['voice', 'restart', 'strike', 'free', 'beat', 'song']) {
    const { m, audio, position } = tone(clock)
    const others = () => Array.from(audio.info().otherPhases[m.id] ?? [])
    audio.on(48, 'low')
    audio.run(180)
    const low = position()
    assert.deepEqual(others(), [])
    audio.on(51, 'middle')
    audio.run(120)
    const middle = position()
    audio.on(60, 'high')
    audio.run(130)
    if (['free', 'beat', 'song'].includes(clock)) {
      assert.deepEqual(others(), [])
      continue
    }

    const advance = clock === 'strike' ? 0 : m.rate
    assert.equal(others().length, 2)
    close(others()[0], low + 0.25 * advance, 0.003)
    close(others()[1], middle + 0.13 * advance, 0.003)
    audio.off('low')
    audio.run(10)
    assert.equal(others().length, 1)
    close(others()[0], middle + 0.14 * advance, 0.003)
  }
})
