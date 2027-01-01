'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { engine } = require('./setup.cjs')
const { hearSteps } = require('../../src/editor/model/row_preview.js')
const { fields, hitClocks, splitInputs } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addMod, insert, route, processResponse } = require('../../src/editor/model/compose.js')
const { contact } = require('../../src/editor/model/contact.js')
const { hitResponse } = require('../../src/editor/model/hit_choices.js')
const { stepHits } = require('../../src/editor/model/step_hits.js')
const { followedContacts } = require('../../src/editor/model/hit_pattern.js')
const { strikeContacts } = require('../../src/editor/model/contact_edit.js')
const {
  drawingChoice,
  listenPosition,
  responseChoice
} = require('../../src/editor/model/choices.js')
const { stepScale } = require('../../src/editor/model/step_scale.js')
const { stepShape, fitShape } = require('../../src/editor/model/step_shape.js')
const { pitchRows } = require('../../src/editor/model/pitch_rows.js')
const { Session } = require('../../src/editor/model/session.js')
const { play } = require('./support/stereo.cjs')
const { host } = require('./support/host.cjs')

function keys(input) {
  const p = build('Steps')
  const [osc] = addPart(p).sources
  const change = route(p, input, osc, 'pitch', 12)
  const row = processResponse(p, change, 'steps')
  const pitch = (info) => info.controls[osc.id][fields.osc.indexOf('pitch')]
  return { p, osc, row, change, pitch }
}

test('a double tap resets a step in one undo and leaves the previous edit intact', () => {
  const { p, row } = keys('pressure')
  row.offset2 = 50
  const s = new Session(p)
  const step = (n) => s.byId.get(row.id)['offset' + n]
  function tap(n, value, first) {
    s.begin('Draw steps')
    const before = s.pending.p
    s.update(s.byId.get(row.id), 'offset' + n, value)
    s.finish(false, first)
    return before
  }
  tap(1, 25)
  tap(2, 0, tap(2, 70))
  assert.equal(step(2), 0)
  s.undo()
  assert.deepEqual([step(1), step(2)], [25, 50])
  s.undo(true)
  assert.equal(step(2), 0)
  tap(2, 0, tap(2, 72))
  s.undo()
  assert.equal(step(2), 50)
})

function tapped(times) {
  const { p, row, pitch } = keys('pressure')
  const contacts = times.map((at) => ({ ...contact.make(), at }))
  const [hand] = addPart(p, 'contact', 'Hand', '', { level: 0, contacts }).sources
  Object.assign(row, {
    clock: hitClocks.steps.value,
    triggerFrom: hand.id,
    slots: 3,
    offset1: 50,
    offset2: 100,
    offset3: 25
  })
  return { p, row, hand, pitch }
}

test('A new pitch row opens an octave, including from either end of a hit connection', () => {
  const p = build('Octave')
  const [osc] = addPart(p).sources
  const [hand] = addPart(p, 'dust').sources
  const steps = addMod(p, 'steps')
  const s = new Session(p)
  const pitch = s.byId.get(osc.id)
  const source = s.byId.get(hand.id)
  const choose = (depth) => hitResponse(s, source, 'steps', pitch.id, 'pitch', depth)
  assert.equal(s.connect(steps.id, pitch.id, 'pitch').link.amount, 12)
  assert.equal(s.connect('pressure', pitch.id, 'pitch').link.amount, 0.2)
  const link = choose().commit()
  const row = s.byId.get(link.from)
  const lane = stepScale(s, link)
  assert.equal(link.amount, 12)
  assert.ok(Math.abs(lane.value(lane.read(row.offset3)) - 7) < 1e-6)
  s.update(pitch, 'pitch', 43)
  assert.equal(choose().commit().amount, -12)
  assert.equal(choose(0.5).commit().amount, 0.5)
})

test('Steps waits for its first picked hit and keeps counting across the hand rhythm', () => {
  const { p, row, pitch } = tapped(Array.from({ length: 16 }, (_, i) => 5 * i))
  Object.assign(row, { every: 7, hitMask: 0b0010010 })
  const run = play(p)
  let step = -1
  for (let n = 0; n < 16; ++n) {
    if ([1, 4].includes(n % 7)) step = (step + 1) % 3
    const info = run(240).info()
    assert.equal(pitch(info), step < 0 ? 0 : [6, 12, 3][step])
    assert.equal(info.heldSteps[row.id] ?? 0, step < 0 ? 0 : 1 << step)
    if (step >= 0) assert.equal(info.steps[row.id], step)
  }
})

test('Seven hits and four values turn against each other, including skipped pulses', () => {
  const rule = { slots: 4, first: 1, every: 7, hitMask: 0b1101011, shift: 0, order: 0 }
  const turn = (n) => stepHits(rule, null, n * 7).map((hit) => hit.step)
  assert.deepEqual(turn(0), [0, 1, null, 2, null, 3, 0])
  assert.deepEqual(turn(1), [1, 2, null, 3, null, 0, 1])
  assert.deepEqual(turn(40000), turn(0))
  rule.shift = 1
  assert.deepEqual(turn(1), [0, 1, null, 2, null, 3, 0])
  rule.order = 1
  assert.deepEqual(turn(1), [2, 3, null, 1, null, 3, 0])
})

test('The visible run groups a simultaneous strike and preserves a late start', () => {
  const { row } = tapped([0, 10, 10, 20])
  row.first = 2
  const ordered = [
    { index: 1, at: 0, level: 60 },
    { index: 3, at: 10, level: 76 },
    { index: 0, at: 10, level: 76 },
    { index: 2, at: 20, level: 68 }
  ]
  const run = () => stepHits(row, ordered).map((x) => [x.number, x.end, x.step])
  assert.deepEqual(run(), [
    [1, 1, null],
    [2, 3, 0],
    [4, 4, 1]
  ])
  row.order = 1
  row.shift = 1
  assert.deepEqual(run(), [
    [1, 1, null],
    [2, 3, 2],
    [4, 4, 1]
  ])
})

test('Pressure shifts the next accent without changing the held step or losing the count', () => {
  const { p, row, pitch } = tapped([0, 12, 24, 36, 48])
  route(p, 'pressure', row, 'shift', 2)
  const run = play(p)
  const first = run(160)
  assert.equal(pitch(first.info()), 6)
  first.post({ type: 'keyPressure', id: 'hit', value: 1 })
  assert.equal(pitch(run(304).info()), 6)
  const moved = run(288).info()
  assert.equal(moved.steps[row.id], 2)
  assert.equal(pitch(moved), 3)
  first.post({ type: 'keyPressure', id: 'hit', value: 0 })
  assert.equal(pitch(run(576).info()), 3)
  assert.equal(pitch(run(576).info()), 6)
  first.post({ type: 'panel', changes: [{ id: row.id, key: 'shift', value: -7 }] })
  assert.equal(pitch(run(576).info()), 3)
})

test('A continuous input moves to the nearest step in both directions', () => {
  for (const depth of [2, -2]) {
    const { p, row } = tapped([12, 24, 36, 48])
    route(p, 'pressure', row, 'shift', depth)
    const run = play(p)
    const { post } = run(160)
    for (const [i, value] of [0.24, 0.31, 0.72, 0.76].entries()) {
      post({ type: 'keyPressure', id: 'hit', value })
      const info = run(576).info()
      const expected = (i + 3 - Math.round(depth * value)) % 3
      assert.equal(info.steps[row.id], expected)
    }
  }
})

test('Shifting Follow keeps the labels attached to the right marks', () => {
  const { p, row, pitch } = tapped([12, 24, 0, 36])
  Object.assign(row, { order: 1, shift: -1 })
  const s = new Session(p)
  assert.deepEqual(followedContacts(s, s.byId.get(row.id)).steps, [[2], [0, 3], [1]])
  const run = play(p)
  assert.equal(pitch(run(160).info()), 6)
  for (const expected of [12, 3, 12]) assert.equal(pitch(run(576).info()), expected)
})

test('Follow plays the same mark in either direction, even after the ridges move', () => {
  const { p, row, hand, pitch } = tapped([0, 10, 20])
  hand.clock = 1
  hand.contacts.forEach((c, i) => (c.place = [45, 76, 22][i]))
  row.order = 1
  route(p, 'wheel', hand, 'seek', 100)
  const run = play(p)
  const { post } = run(128)
  const move = (value) => {
    post({ type: 'wheel', value })
    return pitch(run(512).info())
  }
  assert.deepEqual([0.34, 0.6, 1, 0.6, 0.34, 0].map(move), [3, 6, 12, 12, 6, 3])
})

test('A contact and its step stay paired across rests, crossings and a short row', () => {
  const { p, row, hand, pitch } = tapped([60, 10, 40, 20, 50])
  hand.clock = 1
  hand.contacts[1].level = 0
  const s = new Session(p)
  const notes = s.byId.get(row.id)
  assert.equal(followedContacts(s, notes), undefined)
  notes.order = 1
  const { hand: bars, steps } = followedContacts(s, notes)
  assert.equal(bars.id, hand.id)
  assert.deepEqual(steps, [[0, 3], [1, 4], [2]])
  assert.deepEqual(contact.select({}, 5, steps[1]), { count: 5, i: 1, anchor: 1, indices: [1, 4] })
  const original = structuredClone(s.p)
  const single = strikeContacts(s, bars, bars, [4])
  assert.equal(pitch(play(single.patch)(160).info()), 12)
  assert.deepEqual(s.p, original)
  notes.clock = 0
  assert.equal(followedContacts(s, notes), undefined)
})

test('Follow keeps the strongest contact and resolves a tie in drawing order', () => {
  const { p, row, hand, pitch } = tapped([12, 0, 0])
  row.order = 1
  hand.contacts[2].level = 89
  const run = play(p)
  assert.equal(pitch(run(160).info()), 3)
  assert.equal(pitch(run(600).info()), 6)
  hand.contacts[1].level = 89
  assert.equal(pitch(play(p)(160).info()), 12)
})

test('Following Dust keeps unplayed pulses in the count', () => {
  const { p, row, pitch } = keys('pressure')
  const [dust] = addPart(p, 'dust', 'Stream', '', { rate: 100, scatter: 0, level: 0 }).sources
  Object.assign(row, {
    clock: hitClocks.steps.value,
    triggerFrom: dust.id,
    every: 2,
    order: 1,
    slots: 3,
    offset1: 50,
    offset2: 100,
    offset3: 25
  })
  const s = new Session(p)
  assert.equal(followedContacts(s, s.byId.get(row.id)), undefined)
  const run = play(p)
  for (const expected of [6, 6, 3, 3, 12, 12, 6]) assert.equal(pitch(run(480).info()), expected)
})

test('Hearing one step plays it immediately without moving the hand or its row', () => {
  const { p, row, pitch } = tapped([0, 20, 40])
  row.first = 3
  const s = new Session(p)
  const original = structuredClone(s.p)
  const sample = listenPosition(s, s.byId.get(row.id), 'offset2')
  assert.equal(pitch(play(sample.patch)(160).info()), 12)
  assert.equal(pitch(play(s.p)(160).info()), 0)
  assert.deepEqual(s.p, original)
})

test('A chord keeps a step per note and simultaneous contacts advance once', () => {
  const { p, row, pitch } = tapped([0, 0, 5, 5, 10, 15])
  const run = play(p)
  const first = run(158)
  assert.equal(pitch(first.info()), 6)
  first.post({ type: 'on', id: 'upper', key: 63, v: 97 })
  const both = run(180).info()
  assert.equal(pitch(both), 6)
  assert.equal(both.heldSteps[row.id], 3)
  const next = run(240).info()
  assert.equal(pitch(next), 12)
  assert.equal(next.heldSteps[row.id], 6)
})

test('Switching Steps back to Input restores the live gesture and rearms Hits', () => {
  const { p, row, pitch } = tapped([0, 5, 15, 25])
  const run = play(p)
  const active = run(425)
  assert.equal(pitch(active.info()), 12)
  const set = (value) =>
    active.post({ type: 'panel', changes: [{ id: row.id, key: 'clock', value }] })
  active.post({ type: 'keyPressure', id: 'hit', value: 1 })
  set(0)
  assert.equal(pitch(run(125).info()), 3)
  set(hitClocks.steps.value)
  assert.equal(pitch(run(100).info()), 0)
  assert.equal(pitch(run(180).info()), 6)
})

test('Five sixteenths follow song time across count-in, tempo changes and seeks', () => {
  const { p, row, pitch } = keys('wheel')
  Object.assign(row, {
    clock: hitClocks.steps.beat,
    slots: 5,
    offset1: 0,
    offset2: 25,
    offset3: 50,
    offset4: 75,
    offset5: 100
  })
  const a = host(p)
  const seek = (beat, bpm) => a.post({ type: 'transport', playing: true, beat, bpm })
  const step = (ms, i) => {
    a.run(ms)
    const info = a.info()
    assert.equal(info.steps[row.id], i)
    assert.equal(info.heldSteps[row.id], 1 << i)
    assert.equal(pitch(info), i * 3)
  }
  a.on()
  seek(-0.5, 120)
  step(10, 3)
  step(130, 4)
  step(125, 0)
  a.on(55, 'b')
  seek(2.25, 60)
  step(140, 4)
  step(120, 0)
  a.change(row, 'shift', -1)
  step(20, 0)
  step(230, 2)
  seek(0, 120)
  step(10, 1)
  a.change(row, 'division', 1)
  step(130, 1)
  step(120, 2)
  a.change(row, 'clock', 0)
  step(10, 0)
  a.change(row, 'clock', hitClocks.steps.beat)
  step(10, 2)
})

test('Beat swings alternate ticks across count-in and odd rows, together with Sample & Hold', () => {
  const { p, row, osc } = keys('wheel')
  const clock = { division: 0, swing: 24 }
  Object.assign(row, clock, { clock: hitClocks.steps.beat, slots: 5 })
  const hold = addMod(p, 'hold', 'Catch', clock)
  route(p, 'wheel', hold, 'level', 100)
  route(p, hold, osc, 'shape', 1)
  const a = host(p)
  a.on()
  const at = (position, step, wheel, caught = wheel) => {
    a.post({ type: 'transport', playing: true, beat: position / 4, bpm: 120 })
    a.post({ type: 'wheel', value: wheel })
    a.run(4)
    const { steps, x } = a.info()
    assert.equal(steps[row.id], step)
    assert.ok(Math.abs(x[hold.id] - caught) < 1e-6)
  }
  at(-1.02, 3, 0.1)
  at(-0.86, 3, 0.2, 0.1)
  at(-0.71, 4, 0.3)
  at(0.04, 0, 0.4)
  at(1.12, 0, 0.5, 0.4)
  at(1.26, 1, 0.6)
  at(5.1, 4, 0.7)
  at(5.26, 0, 0.8)
  at(6.04, 1, 0.9)
  for (const m of [row, hold]) a.change(m, 'swing', -24)
  at(0.68, 0, 0.5)
  at(0.82, 1, 0.2)
})

test('Beat marks the passing step through rests without lighting a held note', () => {
  const { p, row } = keys('wheel')
  Object.assign(row, { clock: hitClocks.steps.beat, slots: 5, shift: 1 })
  const a = host(p)
  const seek = (beat, playing = true) => a.post({ type: 'transport', beat, bpm: 120, playing })
  const mark = (i) => {
    a.run(5)
    const { steps, count, heldSteps } = a.info()
    assert.equal(count, 0)
    assert.equal(steps[row.id], i)
    assert.equal(heldSteps[row.id] ?? 0, 0)
  }
  seek(0)
  mark(4)
  a.on()
  a.run(10)
  a.off()
  a.run(1000)
  seek(0.75)
  mark(2)
  seek(0, false)
  mark(undefined)
})

test('Trigger moves once per crossing and ignores peaks inside Gap, even when held', () => {
  const { p, row, pitch } = keys('wheel')
  Object.assign(row, {
    clock: hitClocks.steps.trigger,
    threshold: 50,
    gap: 20,
    order: 1,
    slots: 3,
    offset1: 50,
    offset2: 100,
    offset3: 25
  })
  const run = play(p)
  const { post } = run(33)
  function wheel(value, frames, step, fired = false) {
    post({ type: 'wheel', value })
    const info = run(frames).info()
    assert.equal(info.levels[row.id].output, Number(fired))
    assert.equal(pitch(info), step < 0 ? 0 : [6, 12, 3][step])
    assert.equal(info.heldSteps[row.id] ?? 0, step < 0 ? 0 : 1 << step)
  }
  wheel(0.49, 65, -1)
  wheel(0.5, 73, 0, true)
  wheel(0, 171, 0)
  wheel(1, 1013, 0)
  wheel(0.45, 132, 0)
  wheel(1, 231, 0)
  wheel(0, 109, 0)
  wheel(1, 127, 1, true)
  post({ type: 'on', id: 'two', key: 64, v: 105 })
  wheel(1, 1511, 1)
  wheel(0.3, 83, 1)
  wheel(0.6, 1100, 2, true)
  wheel(0, 67, 2)
  wheel(1, 300, 0, true)
})

test('a shared trigger and input can trade places without leaving a stale step', () => {
  const { p, row, pitch } = keys('wheel')
  const trigger = hitClocks.steps.trigger
  Object.assign(row, { clock: trigger, slots: 2, offset1: 100, offset2: 50 })
  const s = new Session(p)
  const hear = listenPosition(s, s.byId.get(row.id), 'offset1')
  assert.equal(pitch(play(hear.patch)(160).info()), 12)
  const run = play(p)
  const { post } = run(96)
  const select = (value) => post({ type: 'panel', changes: [{ id: row.id, key: 'clock', value }] })
  const check = (value) => assert.equal(pitch(run(97).info()), value)
  post({ type: 'wheel', value: 1 })
  check(12)
  select(0)
  check(6)
  post({ type: 'wheel', value: 0 })
  check(12)
  select(trigger)
  check(0)
  post({ type: 'wheel', value: 1 })
  check(12)
})

test('each finger can trigger the same row independently', () => {
  const { p, row } = keys('pressure')
  row.clock = hitClocks.steps.trigger
  const run = play(p)
  const { post } = run(64)
  const finger = (id, value) => {
    post({ type: 'keyPressure', id, value })
    return run(103).info().heldSteps[row.id]
  }
  assert.equal(finger('hit', 1), 1)
  assert.equal(finger('hit', 0), 1)
  assert.equal(finger('hit', 1), 2)
  post({ type: 'on', id: 'two', key: 64, v: 105 })
  assert.equal(finger('two', 1), 3)
  assert.equal(finger('hit', 0), 3)
  assert.equal(finger('hit', 1), 5)
})

test('one gesture picks a step immediately while moving pan between readings', () => {
  for (const type of ['wheel', 'pressure', 'keyPressure']) {
    const source = type === 'keyPressure' ? 'pressure' : type
    const { p, row } = keys(source)
    const { amp } = p.parts[0]
    row.slots = 4
    route(p, source, amp, 'pan', 80)
    const a = host(p)
    a.on()
    const move = (value) => a.post({ type, id: 'a', value })
    const pan = () => a.info().controls[amp.id][fields.amp.indexOf('pan')]
    move(0)
    a.render(768)
    move(0.25)
    a.render(768)
    assert.equal(pan(), 20)
    move(0.75)
    a.render(64)
    assert.equal(a.info().steps[row.id], 3)
    assert.ok(pan() > 20 && pan() < 25)
    a.render(320)
    assert.ok(pan() > 35 && pan() < 45)
    a.render(448)
    assert.equal(pan(), 60)
  }
})

test('pressure picks a step in either direction and each held finger has a position', () => {
  const { p, row, pitch } = keys('pressure')
  Object.assign(row, { slots: 4, offset1: 0, offset2: 75, offset3: 25, offset4: 100 })
  const run = play(p)
  const { post } = run(128)
  const finger = (id, value) => post({ type: 'keyPressure', id, value })
  function check(index, held, note) {
    const info = run(128).info()
    assert.equal(info.steps[row.id], index)
    assert.equal(info.heldSteps[row.id], held)
    assert.equal(pitch(info), note)
  }

  check(0, 1, 0)
  finger('hit', 0.25)
  check(1, 2, 9)
  post({ type: 'on', id: 'two', key: 64, v: 105 })
  finger('two', 1)
  check(3, 10, 12)
  finger('two', 0.5)
  check(2, 6, 3)
  finger('hit', 0.64)
  check(2, 4, 3)
  finger('two', 0.249)
  check(0, 5, 0)
})

test('a stepped rise follows each delayed part from its own attack', () => {
  const { p, osc, row } = keys('wheel')
  const later = addPart(p, 'osc', 'Late', '', {}, { wait: 64 })
  const attack = addMod(p, 'env', 'Rise', { clock: 1, a: 40, d: 50, s: 100 })
  p.links.find((l) => l.to === row.id).from = attack.id
  route(p, row, later.sources[0], 'pitch', 12)
  const run = play(p)
  const pitch = (info, source) => info.controls[source.id][fields.osc.indexOf('pitch')]
  const first = run(3200).info()
  assert.equal(pitch(first, osc), 12)
  assert.equal(pitch(first, later.sources[0]), 0)
  assert.equal(pitch(run(2304).info(), later.sources[0]), 12)
})

test('a delayed part waits for its own crossing and rearms after Input', () => {
  const { p, row, pitch } = keys('wheel')
  const late = addPart(p, 'osc', 'Late', '', {}, { wait: 64 }).sources[0]
  const attack = addMod(p, 'env', 'Rise', { clock: 1, a: 40, d: 50, s: 100 })
  p.links.find((l) => l.to === row.id).from = attack.id
  route(p, row, late, 'pitch', 12)
  Object.assign(row, {
    clock: hitClocks.steps.trigger,
    threshold: 80,
    slots: 2,
    offset1: 50,
    offset2: 100
  })
  const run = play(p)
  const check = (frames, first, second) => {
    const info = run(frames).info()
    assert.equal(pitch(info), first)
    assert.equal(info.controls[late.id][fields.osc.indexOf('pitch')], second)
  }
  check(3200, 6, 0)
  check(2304, 6, 6)
  const { post } = run(64)
  const select = (value) => post({ type: 'panel', changes: [{ id: row.id, key: 'clock', value }] })
  select(0)
  check(160, 12, 12)
  post({ type: 'panel', changes: [{ id: attack.id, key: 's', value: 0 }] })
  check(4800, 6, 6)
  select(hitClocks.steps.trigger)
  check(160, 0, 0)
})

test('a pasted response keeps the displayed shape on either side of a signed conversion', () => {
  for (const signed of [false, true])
    for (const scale of [0, 1, 2, 3]) {
      const p = build('Shape')
      const part = addPart(p)
      const source = signed ? addMod(p, 'lfo', 'Bend') : 'velocity'
      const movement = route(p, source, part.amp, 'pan', -37, 'pressure', {
        curve: 44,
        scale,
        viaAmount: 58
      })
      const s = new Session(p)
      const before = structuredClone(s.p)
      const link = s.byId.get(movement.id)
      const copy = { name: 'Ripple', heights: [-100, -32, 48, 100] }
      const edit = responseChoice(s, link, 'Shape with Ripple', 'steps', copy)
      const { patch } = edit.hear()
      const listen = hearSteps(s, edit.hear(), link.id, p.seq.bpm)
      assert.ok(listen.listenMs > 400)
      assert.deepEqual(s.p, before)
      const row = edit.commit()
      assert.equal(row.name, 'Ripple')
      assert.equal(row.slots, 4)
      assert.equal(row.clock, 0)
      assert.deepEqual(s.p, patch)
      const current = s.byId.get(movement.id)
      assert.deepEqual({ ...current, scale: movement.scale, from: movement.from }, movement)
      const shown = stepShape(row, stepScale(s, current))
      for (const [i, y] of shown.heights.entries())
        assert.ok(
          Math.abs(y - copy.heights[i]) < 1e-5,
          JSON.stringify({ signed, scale, i, y, shown })
        )
      s.undo()
      assert.deepEqual(s.p, before)
    }
})

test('a hand plays its own timing through the last hit of a borrowed row', () => {
  const { p, row, hand } = tapped([0, 90, 1350])
  const s = new Session(p)
  const target = s.byId.get(row.id)
  const { choice } = drawingChoice(s, target, 'Paste shape', { offset3: 67 })
  const { patch, listenMs, player } = hearSteps(s, choice.hear(), row.id, 120)
  assert.equal(listenMs, 1850)
  assert.equal(player.sources[0].id, hand.id)
  assert.deepEqual(patch.mods, [{ ...row, offset3: 67 }])
  assert.deepEqual(patch.parts, s.p.parts)
  assert.equal(target.offset3, 25)
})

test('a beat row previews a cycle at the playing tempo without adding a second clock', () => {
  const { p, row } = keys('wheel')
  Object.assign(row, { clock: hitClocks.steps.beat, slots: 5, division: 1 })
  const s = new Session(p)
  const { choice } = drawingChoice(s, s.byId.get(row.id), 'Paste shape', { offset3: 67 })
  const { patch, listenMs } = hearSteps(s, choice.hear(), row.id, 100)
  assert.equal(listenMs, 1500)
  const swung = choice.hear()
  swung.patch.mods[0].swing = 28
  assert.equal(hearSteps(s, swung, row.id, 100).listenMs, 1584)
  assert.deepEqual(patch.mods, [{ ...row, offset3: 67 }])
  assert.deepEqual(patch.links, p.links)
})

test('a stopped preview visits every step without replacing the player or adding automation', () => {
  for (const settings of [{ clock: 0 }, { clock: 2 }, { order: 1 }]) {
    const p = build('Walk')
    const part = addPart(p)
    const [osc] = part.sources
    const kind = 'order' in settings ? 'variation' : 'steps'
    const row = addMod(p, kind, 'Notes', settings)
    route(p, row, osc, 'pitch', 12)
    if (kind === 'steps') route(p, 'wheel', row, 'level', 100)
    const s = new Session(p)
    const before = structuredClone(s.p)
    const sign = kind === 'variation' ? -1 : 1
    const values = { slots: 4, offset1: 25, offset2: 50 * sign, offset3: 100, offset4: 75 * sign }
    const edit = drawingChoice(s, s.byId.get(row.id), 'Paste shape', values)
    const { patch, listenMs } = hearSteps(s, edit.choice.hear(), row.id, p.seq.bpm)
    const dsp = engine(48000)
    dsp.message({ type: 'program', patch, restart: true, audition: true })
    dsp.message({ type: 'on', id: 'audition', key: 60, v: 100, whenIdle: true })
    const played = new Set()
    for (let at = 0; at < listenMs * 48; at += 128) {
      dsp.render(new Float32Array(128), new Float32Array(128))
      played.add(dsp.info().controls[osc.id][fields.osc.indexOf('pitch')])
    }
    assert.deepEqual([...played], [3, 6 * sign, 12, 9 * sign], JSON.stringify(settings))
    assert.deepEqual(patch.automation, before.automation)
    assert.deepEqual(s.p, before)
    edit.choice.commit()
    assert.equal(s.p.mods.length, 1)
    assert.deepEqual(s.p.links, before.links)
    assert.equal(s.p.parts[0].rule, undefined)
    assert.equal(s.p.mods[0].clock, row.clock)
    assert.equal(s.p.mods[0].order, row.order)
  }
})

test('a copied step shape keeps its direction across bent ranges and leaves the new player in charge', () => {
  const { p, row, change } = keys('wheel')
  Object.assign(change, { amount: -12, curve: 50 })
  const source = new Session(p)
  const copy = stepShape(row, stepScale(source, source.byId.get(change.id)))
  assert.equal(copy.heights[0], 100)
  assert.equal(copy.heights.at(-1), -100)
  assert.equal(copy.pitches.at(-1), -12)
  row.offset5 = 0
  const other = build('Movement')
  const part = addPart(other)
  const movement = addMod(other, 'variation', 'Accent', { order: 1, offset8: 32 })
  const link = route(other, movement, part.amp, 'pan', 46, 'pressure', {
    curve: -31,
    viaAmount: 73
  })
  const s = new Session(other)
  assert.deepEqual(pitchRows(s, null, { shape: copy }), [
    { name: copy.name, pitches: copy.pitches.map((v) => Number(v.toFixed(2))) }
  ])
  const target = s.byId.get(movement.id)
  const scale = stepScale(s, s.byId.get(link.id))
  const values = fitShape(target.kind, copy, scale)
  const before = structuredClone(s.p)
  const edit = drawingChoice(s, target, 'Paste shape', values)
  const trial = edit.choice.hear()
  assert.deepEqual(s.p, before)
  edit.choice.commit()
  assert.deepEqual(s.p, trial.patch)
  const after = s.byId.get(target.id)
  assert.equal(after.slots, 5)
  assert.equal(after.offset8, 32)
  assert.equal(after.order, 1)
  assert.deepEqual(s.p.links, before.links)
  for (const [i, y] of stepShape(after, scale).heights.entries())
    assert.ok(Math.abs(y - copy.heights[i]) < 1e-5)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('a free Variation becomes Steps in source units or snaps to the pitch ruler', () => {
  const { p, change } = keys('velocity')
  const source = addMod(p, 'variation', 'Tilt', {
    slots: 3,
    offset1: -100,
    offset2: -15,
    offset3: 100
  })
  const shape = stepShape(source)
  const s = new Session(p)
  assert.deepEqual(fitShape('steps', shape), { slots: 3, offset1: 0, offset2: 42.5, offset3: 100 })
  const scale = stepScale(s, s.byId.get(change.id))
  const values = fitShape('steps', shape, scale)
  assert.ok(Math.abs(scale.semitones(values.offset2) - 5) < 1e-6)
})

test('a pitch shape plays the named intervals through bent, negative and short routes', () => {
  const { p, change } = keys('wheel')
  const s = new Session(p)
  const link = s.byId.get(change.id)
  const run = (count, name) => {
    const lane = stepScale(s, link)
    const row = lane.runs(count).find((row) => row.name === name)
    assert.equal(row.raw.length, count)
    assert.ok(row.raw.every((raw) => raw >= 0 && raw <= 100))
    row.raw.forEach((raw, i) =>
      assert.ok(Math.abs(lane.value(lane.read(raw)) - row.steps[i]) < 1e-6)
    )
    return row.steps
  }
  s.update(link, 'curve', -77)
  assert.deepEqual(run(5, 'Minor'), [0, 2, 3, 5, 7])
  assert.deepEqual(run(8, 'Major triad'), [0, 4, 7, 12, 7, 4, 0, 4])
  s.update(link, 'amount', -12)
  assert.deepEqual(run(5, 'Minor'), [0, -2, -4, -5, -7])
  s.update(link, 'amount', 4)
  const near = stepScale(s, link).runs(3)
  assert.ok(near.every((row) => new Set(row.steps).size >= 2))
  assert.equal(new Set(near.map((row) => String(row.steps))).size, near.length)
  s.update(link, 'amount', 0.25)
  assert.deepEqual(stepScale(s, link).runs(5), [])
})

test('a borrowed melody survives bend, reverse and a destination below the root', () => {
  const { p, change } = keys('wheel')
  const s = new Session(p)
  const link = s.byId.get(change.id)
  s.update(link, 'curve', 63)
  s.update(link, 'scale', 2)
  s.update(link, 'amount', -12)
  const scale = stepScale(s, link)
  const line = { name: 'Bars', pitches: [0, 4, 7, 4] }
  const runs = scale.runs(5, [line, { ...line, name: 'Echo' }])
  assert.equal(runs[0].name, 'Bars')
  assert.equal(
    runs.some((x) => x.name === 'Echo'),
    false
  )
  assert.deepEqual(runs[0].steps, [-12, -8, -5, -8, -12])
  for (const [i, x] of runs[0].raw.entries()) {
    assert.ok(x >= 0 && x <= 100)
    assert.ok(Math.abs(scale.semitones(x) - runs[0].steps[i]) < 1e-7)
  }
})

test('the row reads destination units through either orientation of a bent movement', () => {
  const { p, row, change } = keys('wheel')
  const s = new Session(p)
  const link = s.byId.get(change.id)
  for (const amount of [-12, 12]) {
    s.update(link, 'amount', amount)
    for (const scale of [0, 1, 2, 3]) {
      s.update(link, 'scale', scale)
      for (const curve of [-83, 0, 60]) {
        s.update(link, 'curve', curve)
        const lane = stepScale(s, link)
        for (const raw of [0, 15, 50, 75, 100]) {
          assert.ok(Math.abs(lane.write(lane.read(raw)) - raw) < 1e-8)
        }
        const fifth = lane.snap(lane.parse(0.58 * amount + ' st'))
        const v = lane.write(fifth)
        assert.ok(Math.abs(lane.value(lane.read(v)) - Math.sign(amount) * 7) < 1e-8)
      }
    }
  }
  assert.equal(s.byId.get(row.id).offset3, 50)
})

test('a blend step names the sides it feeds and accepts either shares or a percentage of B', () => {
  const p = build('Sides')
  const type = splitInputs.findIndex((split) => split.id === 'balance')
  const split = insert(p, addPart(p), 'parallel', { type, balance: 100 })
  Object.assign(split.lanes[0], { name: 'Rail', input: 2 })
  Object.assign(split.lanes[1], { name: 'Block', input: 1 })
  const link = route(p, addMod(p, 'steps'), split, 'balance', -100)
  const s = new Session(p)
  const fader = s.param(s.byId.get(split.id), 'balance')
  const scale = stepScale(s, s.byId.get(link.id))
  assert.equal(scale.format(scale.read(0), true), 'Rail')
  assert.equal(scale.format(scale.read(100), true), 'Block')
  assert.deepEqual(scale.blend.positions.map((y) => scale.format(y)), ['A', '50/50', 'B'])
  for (const value of ['75/25', '3:1', '25 %', '25']) {
    assert.equal(fader.parse(value), 25)
    const y = scale.parse(value)
    assert.equal(scale.write(y), 75)
    assert.equal(scale.format(y, true), 'Block 75% · Rail 25%')
  }
  assert.equal(scale.parse('a'), -100)
  assert.equal(scale.parse('B'), 100)
  assert.ok(Number.isNaN(fader.parse('0/0')))
  assert.equal(s.param(s.byId.get(link.id), 'amount').format(), '-100 %')
})

test('partial blends keep their range and only catch the midpoint while drawing', () => {
  const p = build('Pair')
  const body = insert(p, addPart(p), 'body', { mode: 0, partner: 4, aim: 40 })
  const link = route(p, addMod(p, 'steps'), body, 'aim', 40)
  const s = new Session(p)
  const lane = stepScale(s, s.byId.get(link.id))
  assert.deepEqual(lane.blend.positions.map((y) => lane.format(y)), ['60/40', '50/50', '20/80'])
  assert.equal(lane.blend.hint(0), 'String')
  assert.equal(lane.blend.hint(100), 'Bell')
  assert.equal(lane.draw(-47), -50)
  assert.equal(lane.draw(-40), -40)
  const shape = fitShape('steps', { heights: [-47, 100] }, lane)
  assert.ok(Math.abs(shape.offset1 - 26.5) < 1e-8)
  s.update(s.byId.get(body.id), 'aim', 10)
  const side = stepScale(s, s.byId.get(link.id))
  assert.deepEqual(side.blend.positions, [-100, 100])
})

test('a ratio step names the result, including through an inverted response', () => {
  const p = build('Intervals')
  const [osc] = addPart(p).sources
  const link = route(p, 'wheel', osc, 'ratio', 3, '', { scale: 2 })
  const row = processResponse(p, link, 'steps')
  const s = new Session(p)
  const lane = stepScale(s, s.byId.get(link.id))

  assert.equal(lane.format(lane.read(0)), '4:1')
  assert.equal(lane.format(lane.read(100)), '1:1')
  assert.equal(lane.format(lane.snap(lane.parse('1.48'))), '3:2')
  s.update(s.byId.get(row.id), 'offset1', lane.write(lane.parse('3:2')))
  const info = play(s.p)(128).info()
  assert.ok(Math.abs(info.controls[osc.id][fields.osc.indexOf('ratio')] - 1.5) < 1e-10)
})
