'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { engine, library } = require('./setup.cjs')
const { play } = require('./support/stereo.cjs')
const { host } = require('./support/host.cjs')
const { hitLaunch, grainRead } = require('../../src/knf/patch/catalog.js')
const { contact } = require('../../src/editor/model/contact.js')
const { capture, dragGroup, shape } = require('../../src/editor/model/contact_group.js')
const { positions, spaceRidges } = require('../../src/editor/model/contact_surface.js')
const { copyContacts, pasteContacts } = require('../../src/editor/model/contact_edit.js')
const { Session } = require('../../src/editor/model/session.js')
const { build } = require('../../src/editor/model/create.js')
const { media } = require('../../src/editor/model/material.js')
const { addPart, addSource, route } = require('../../src/editor/model/compose.js')

const peak = (row) => row.reduce((a, x) => Math.max(a, Math.abs(x)), 0)
const point = (at, level = 72) => ({ ...contact.make(), at, level, decay: 6, rise: 0.1 })
const wheel = (value) => ({ type: 'wheel', value })

function surface(direction) {
  const p = build('Steps')
  const part = addPart(
    p,
    'contact',
    'Wood',
    '',
    {
      contacts: [point(0), point(71), point(42)],
      clock: 1,
      direction
    },
    { a: 0.1, s: 100 }
  )
  const hand = part.sources[0]
  route(p, 'wheel', hand, 'seek', 100)
  return { p, part, hand }
}

test('The hand crosses a placed ridge on the next stroke, even on a held key', () => {
  const { p, hand } = surface(0)
  hand.contacts = [{ ...point(0), place: 75 }]
  const patch = media.open(media.pack(p)).patch
  assert.deepEqual(positions(patch.parts[0].sources[0].contacts), [75])
  const run = host(patch)
  run.on(60)
  run.run(40)
  run.post(wheel(0.5))
  assert.equal(peak(run.run(64)), 0)
  run.change(hand, 'contacts', [{ ...point(0), place: 25 }])
  assert.equal(peak(run.run(64)), 0)
  run.post(wheel(0))
  assert.ok(peak(run.run(64)) > 0.01)
  hand.contacts[0].place = 1000
  assert.throws(() => media.inspect(media.pack(p)))
})

test('Moving, spacing or copying ridges keeps the timed stroke intact', () => {
  const { p, hand } = surface(0)
  const rows = hand.contacts
  const original = structuredClone(rows)
  assert.deepEqual(positions(rows).slice(0, 2), [6, 94])
  const group = capture(rows, [0, 2], true)
  shape(rows, group, dragGroup(group, 0, 'ridge', 82, 0))
  const x = positions(rows)
  assert.equal(x[2], 99.5)
  assert.equal(x[1], 94)
  assert.equal(x[2] - x[0], group.spread)
  shape(rows, group, { place: 30, spread: 29 })
  assert.deepEqual(positions(rows), [30, 94, 59])
  spaceRidges(rows, [0, 1, 2])
  assert.deepEqual(positions(rows), [6, 94, 50])
  assert.deepEqual(
    rows.map(({ place, ...p }) => p),
    original
  )
  const s = new Session(p)
  const copy = copyContacts(rows, [0, 2], true)
  const paste = pasteContacts(s, s.byId.get(hand.id), copy, 82)
  const trial = paste.hear().patch
  assert.deepEqual(s.p, p)
  paste.commit()
  assert.deepEqual(s.p, trial)
  assert.deepEqual(positions(s.byId.get(hand.id).contacts), [6, 94, 50, 55.5, 99.5])
  s.undo()
  assert.deepEqual(s.p, p)
})

test('Tuning the lowest selected note transposes the whole voicing from the original frequencies', () => {
  const rows = [661.5, 300, 440].map((hz) => ({ ...point(0), hz, width: 18 }))
  const base = capture(rows, [0, 2], true)
  const original = structuredClone(rows)
  shape(rows, base, { low: 880 })
  assert.deepEqual(
    rows.map((p) => [p.hz, p.width]),
    [
      [1323, 36],
      [300, 18],
      [880, 36]
    ]
  )
  shape(rows, base, { low: 440 })
  assert.deepEqual(rows, original)
})

test('Spreading just the starts preserves each hit, including simultaneous attacks', () => {
  const rows = [5, 8, 14, 10].map((t) => point(t))
  const group = capture(rows, [0, 1, 2])
  const timing = () => rows.map((p) => p.at)
  assert.equal(group.spread, 9)
  shape(rows, group, { spread: 30 })
  assert.deepEqual(timing(), [5, 15, 35, 10])
  shape(rows, group, { spread: 0 })
  assert.deepEqual(timing(), [5, 5, 5, 10])
  shape(rows, capture(rows, [0, 1, 2]), { spread: 20 })
  assert.deepEqual(timing(), [5, 15, 25, 10])
  assert.ok(rows.every((p) => p.decay === 6 && p.rise === 0.1))
})

test('a key arms Rake, movement strikes and stopping lets the last contact finish', () => {
  for (const direction of [0, 1, 2]) {
    const { p } = surface(direction)
    const copy = media.open(media.pack(p)).patch
    assert.equal(copy.parts[0].sources[0].direction, direction)
    const run = play(copy)
    const { post, samples } = run(8192)
    assert.equal(peak(samples), 0)
    for (const [value, plays] of [
      [1, direction !== 2],
      [0, direction !== 1]
    ]) {
      post(wheel(value))
      const { samples } = run(12000)
      if (plays) assert.ok(peak(samples) > 0.01)
      else assert.equal(peak(samples), 0)
      assert.equal(peak(run(16000).samples), 0)
    }
  }
})

test('an idle preview taps one ridge without moving the rake or retriggering a held key', () => {
  const { p, hand, part } = surface(2)
  const index = 1
  hand.contacts[index].hz = 2700
  const listen = { type: 'listen', id: hand.id, band: 'contact', index }
  const audition = { whenIdle: true }
  const hear = (point) => {
    const h = host(p)
    h.post(point)
    h.on(48, 'preview', 109, audition)
    return h.run(15)
  }

  const raw = hear(listen)
  const ringing = hear({ type: 'listen', id: part.id, strike: { id: hand.id, index } })
  assert.ok(peak(raw) > 0.01 && peak(ringing) > 0.01)
  assert.notDeepEqual(raw, hear({ ...listen, index: 0 }))

  const live = host(p)
  live.on()
  live.post(listen)
  live.on(48, 'preview', 109, audition)
  assert.equal(peak(live.run(50)), 0)
  live.post(wheel(1))
  assert.equal(peak(live.run(50)), 0)
  live.post(wheel(0))
  assert.ok(peak(live.run(50)) > 0.01)

  // the preview preserves the row's noise, gain and contact envelope.
  hand.clock = 0
  hand.contacts[index].at = 0
  assert.deepEqual(raw, play(p, hand, 'contact', index)(raw.length).samples)
})

test('a silent Rake can launch grains without a clock or an audible driver', () => {
  const { p, part, hand } = surface(2)
  hand.level = 0
  const id = media.fromSamples(new Float32Array(4801).fill(0.25), 48000, 'Flat')
  const take = addSource(p, part, 'take', {
    asset: { id },
    clock: grainRead,
    gate: hitLaunch,
    seek: 50,
    size: 5,
    skew: 10,
    spray: 0
  })
  take.triggerFrom = hand.id
  const again = media.open(media.pack(p)).patch
  const run = play(again)
  const { post, samples } = run(4096)
  assert.equal(peak(samples), 0)
  post(wheel(1))
  assert.equal(peak(run(12000).samples), 0)
  post(wheel(0))
  const grains = run(12000).samples
  assert.ok(peak(grains) > 0.01)
  assert.ok(grains.every((x) => x >= 0))
  assert.equal(peak(run(12000).samples), 0)
})

test('Two players alternate in crossing order, including the return trip', () => {
  const { p, part, hand } = surface(0)
  hand.level = 0
  const players = [1, 2].map((first) =>
    addSource(p, part, 'take', {
      clock: grainRead,
      gate: hitLaunch,
      triggerFrom: hand.id,
      size: 5,
      first,
      every: 2
    })
  )
  const run = play(p)
  const { post } = run(4096)
  // The drawing is stored left, right, middle. Once each grain has ended
  // its player still reports which ridges it crossed since the last frame.
  for (const [position, odd, even] of [
    [1, 3, 4],
    [0, 4, 3],
    [0.4, 1, 0],
    [0, 0, 1]
  ]) {
    post(wheel(position))
    const { grainHits, grains } = run(4096).info()
    assert.deepEqual(
      players.map((m) => grainHits[m.id] ?? 0),
      [odd, even]
    )
    for (const m of players) assert.equal(grains[m.id]?.length ?? 0, 0)
    assert.deepEqual(run(128).info().grainHits, {})
  }
})

test('Each player can follow a direction through a partial return and count just those hits', () => {
  const { p, part, hand } = surface(0)
  hand.level = 0
  const players = [
    [1, 1],
    [2, 1],
    [1, 2]
  ].map(([direction, every]) =>
    addSource(p, part, 'take', {
      clock: grainRead,
      gate: hitLaunch,
      triggerFrom: hand.id,
      size: 5,
      direction,
      first: every,
      every
    })
  )
  const run = play(media.open(media.pack(p)).patch)
  const { post } = run(4096)
  // Row bits, left to right, are 1, 4 and 2. Reverse after the middle mark.
  for (const [position, right, left, evenRight] of [
    [0.4, 1, 0, 0],
    [0.7, 4, 0, 4],
    [0.2, 0, 4, 0],
    [1, 6, 0, 2],
    [0, 0, 7, 0],
    [1, 7, 0, 4]
  ]) {
    post(wheel(position))
    const { grainHits } = run(4096).info()
    assert.deepEqual(
      players.map((m) => grainHits[m.id] ?? 0),
      [right, left, evenRight]
    )
  }
})

test('Ridgeline plays the same outward stroke, then returns on steel or wood', () => {
  const { patch, other } = library.get('ridgeline').open()
  const loop = (p) => {
    const player = engine(48000)
    player.message({ type: 'program', patch: p, restart: true })
    player.message({ type: 'loop', play: true })
    const a = new Float32Array(3 * 48000),
      right = new Float32Array(128)
    for (let i = 0; i < a.length; i += 128) player.render(a.subarray(i, i + 128), right)
    return a
  }
  const a = loop(patch),
    b = loop(other)
  assert.ok(peak(a) > 0.05)
  assert.deepEqual(a.subarray(0, 96000), b.subarray(0, 96000))
  assert.ok(peak(a.map((x, i) => x - b[i])) > 0.03)
})

test('one hand can play both materials and leave the wires ringing after a stop', () => {
  const { patch } = library.get('ridgeline').open()
  patch.mods.find((m) => m.name === 'Auto').value = 0
  const run = play(patch)
  const { post, samples } = run(4096)
  assert.equal(peak(samples), 0)
  post({ type: 'on', key: 36, id: 'hand', v: 120 })
  assert.equal(peak(run(4096).samples), 0)
  for (const pos of [1, 0]) {
    post(wheel(pos))
    const { samples } = run(16000)
    assert.ok(peak(samples) > 0.02)
    assert.ok(peak(samples.subarray(4800)) > 0.002)
  }
})
