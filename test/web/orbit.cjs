'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { play } = require('./support/stereo.cjs')
const { cyclePart } = require('../../src/editor/model/capture.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, route } = require('../../src/editor/model/compose.js')
const { media, sampleExtent } = require('../../src/editor/model/material.js')
const { requires } = require('../../src/editor/model/assignment.js')
const { Session } = require('../../src/editor/model/session.js')
const { orbitRead, grainRead } = require('../../src/knf/patch/catalog.js')

function sample(settings = {}) {
  const p = build('Window')
  const take = { asset: { id: 'deep' }, clock: orbitRead, ...settings }
  const b = addPart(p, 'take', 'Cut', '', take, { a: 0.1, s: 100 })
  return { p, m: b.sources[0] }
}

test('Orbit shows the sounding window and the played cycle in either direction', () => {
  // 375 Hz gives one cycle every 128 frames. compare with the actual source after attack.
  const { p, m } = sample({
    root: 69,
    track: 0,
    pitch: -3,
    cents: 1200 * Math.log2(375 / 440) + 300
  })
  const frame = media.frames.get(m.asset.id)
  for (const side of [1, -1]) {
    m.start = side > 0 ? 10 : 70
    m.end = 80 - m.start
    for (const seek of [0, 23.57, 100]) {
      m.seek = seek
      const view = math.orbit(m, frame, math.hz(48), 48000)
      const { centre, radius, cycle } = view
      assert.ok(Math.abs(2 * radius * sampleExtent(frame) - side * m.orbitSpan) < 1e-10)
      assert.ok(centre - Math.abs(radius) >= 0.1 - 1e-10)
      assert.ok(centre + Math.abs(radius) <= 0.7 + 1e-10)
      assert.ok(Math.abs(view.hz - 375) < 1e-10)
      assert.equal(cycle.at(-1), cycle[0])

      const heard = play(p, m)(512)
      const period = heard.samples.slice(-128)
      const expected = period.map((_, i) => cycle[(i * (cycle.length - 1)) / period.length])
      const peak = (a) => Math.max(...a.map(Math.abs))
      const gain = peak(period) / peak(expected)
      assert.ok(gain > 0)
      assert.ok(period.every((x, i) => Math.abs(x - expected[i] * gain) < 1e-7))
      assert.ok(Math.abs(heard.info().cursor[m.id] - centre) < 1e-6)
    }
  }
})

test('An Orbit frame keeps the sounding pitch and level in an independent table', () => {
  const s = new Session(
    sample({
      root: 69,
      track: 0,
      pitch: -3,
      cents: 1200 * Math.log2(375 / 440) + 300,
      level: 62,
      pan: -29,
      start: 85,
      end: 11,
      seek: 38
    }).p
  )
  const original = s.p.parts[0]
  const m = original.sources[0]
  const key = math.hz(48)
  const view = math.orbit(m, media.frames.get(m.asset.id), key, 48000)
  const frame = {
    samples: Array.from(view.cycle.subarray(0, -1)),
    transpose: 12 * Math.log2(view.hz / key),
    level: m.level,
    pan: m.pan
  }
  const b = s.edit('Layer', () => cyclePart(s, frame))
  const t = b.sources[0]
  assert.ok(Math.abs(math.tuned(t, key) - view.hz) < 1e-8)
  assert.equal(t.width, 0)
  assert.equal(t.asset, undefined)
  assert.equal(t.cycles.rows[0].frames.length, 1)
  assert.equal(m.clock, orbitRead)

  // listen at both sources with the same amplitude envelope after reopening.
  const p = media.open(media.pack(s.p)).patch
  p.parts[1].amp.a = p.parts[0].amp.a
  p.parts[1].amp.s = p.parts[0].amp.s
  const orbit = play(p, m)(1024)
  const table = play(p, t)(1024)
  for (const lane of ['samples', 'right']) {
    const expected = orbit[lane].slice(256)
    assert.ok(Math.max(...expected) > 0.0001)
    assert.ok(expected.every((x, i) => Math.abs(x - table[lane][i + 256]) < 0.00001))
  }
  s.undo()
  assert.equal(s.p.parts.length, 1)
  assert.equal(s.p.parts[0].sources[0].asset.id, m.asset.id)
})

test('Orbit can use the last two samples or a single silent location', () => {
  const { m } = sample({ orbitSpan: 100 })
  const frame = { rate: 48000, samples: Float32Array.of(0.1, -0.4) }
  const preview = () => math.orbit(m, frame, 440, 48000).cycle
  assert.ok(Math.max(...preview()) > 0.2)
  m.start = m.end = 100
  assert.ok(preview().every((x) => Math.abs(x) < 1e-6))
})

test('Milliseconds address the file while modulation moves along a reversed cut', () => {
  const s = new Session(sample({ start: 75, end: 25, seek: 30 }).p)
  const m = s.p.parts[0].sources[0]
  const link = route(s.p, 'pressure', m, 'seek', 10)
  s.refresh()
  const length = sampleExtent(media.frames.get(m.asset.id))
  const position = s.param(m, 'seek')
  const amount = s.param(link, 'amount')
  const check = (field, where, expected) => {
    const ms = String(where * length) + ' ms'
    assert.ok(Math.abs(field.parse(ms) - expected) < 1e-8)
    assert.ok(Math.abs(field.alternate().to(expected) - where * length) < 1e-8)
  }
  check(s.param(m, 'start'), 0.9, 90)
  check(s.param(m, 'end'), 0.4, 40)
  check(position, 0.55, 40)
  check(amount, -0.1, 20)
  s.update(m, 'end', 75)
  assert.equal(position.alternate(), null)
  s.update(m, 'end', 100)
  check(position, 0.9, 60)
  check(amount, 0.1, 40)
})

test('Switching sample readers parks assignments without dropping them', () => {
  const s = new Session(sample().p)
  const m = s.p.parts[0].sources[0]
  const link = route(s.p, 'pressure', m, 'orbitSpan', 10)
  s.refresh()
  const need = (key) => requires(s, m, key)
  assert.equal(need('orbitSpan'), undefined)
  assert.equal(need('seek'), undefined)
  assert.equal(need('size'), 'Grains')
  s.update(m, 'clock', grainRead)
  assert.equal(need('orbitSpan'), 'Orbit')
  assert.equal(need('seek'), undefined)
  assert.equal(need('size'), undefined)
  s.update(m, 'clock', 0)
  assert.equal(need('seek'), 'Grains or Orbit')
  const restored = media.open(media.pack(s.p)).patch
  assert.equal(restored.links.find((l) => l.id === link.id).key, 'orbitSpan')
})
