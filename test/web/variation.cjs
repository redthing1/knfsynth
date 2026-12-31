'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { host } = require('./support/host.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addMod, addPad, addPart, insert, route } = require('../../src/editor/model/compose.js')
const { fields, variationModes } = require('../../src/knf/patch/catalog.js')
const { sourceRange } = require('../../src/editor/model/assignment.js')
const { validate } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')
const { stepParameter, stepScale } = require('../../src/editor/model/step_scale.js')
const { listenPosition } = require('../../src/editor/model/choices.js')
const { variationRows, voiceLinks } = require('../../src/editor/model/variation.js')
const { separate } = require('../../src/editor/model/movements.js')

const mode = (name) => Object.keys(variationModes).indexOf(name)

function voice(name) {
  const p = build('Touch')
  const b = addPart(p, 'osc', 'Bow', '', {}, { r: 1200 })
  const m = addMod(p, 'variation', 'Change', {
    order: mode(name),
    slots: 4,
    offset1: -50,
    offset2: 25,
    offset3: 0,
    offset4: 75
  })
  route(p, m, b.amp, 'pan', 80)
  return { p, b, m }
}

function read(s, m, amp) {
  s.run(3)
  const info = s.info()
  const step = info.steps[m.id]
  const held = info.heldSteps[m.id]
  if (amp) assert.equal(info.controls[amp.id][fields.amp.indexOf('pan')], 80 * info.x[m.id])
  return [step, held, info.x[m.id]]
}

test('a voice audition follows separated offsets, leaving other clocks and the patch alone', () => {
  const { p, b, m } = voice('rotate')
  const fine = route(p, m, b.sources[0], 'cents', 12)
  const other = addMod(p, 'variation', 'Left', { order: m.order, slots: 3 })
  const held = addMod(p, 'variation', 'Right', { order: mode('held'), slots: 4 })
  const off = addMod(p, 'variation', 'Off', { order: m.order, slots: 4, on: 0 })
  const own = separate(p, m)
  fine.from = own.id
  own.offset3 = -75
  const s = new Session(p)
  const before = structuredClone(s.p)
  const first = s.byId.get(m.id)
  assert.deepEqual(
    voiceLinks(s, first).map((l) => l.id),
    [p.links[0].id, fine.id]
  )

  const heard = listenPosition(s, first, 'offset3').patch
  const get = (id) => heard.mods.find((row) => row.id === id)
  for (const item of [other, held, off]) assert.deepEqual(get(item.id), s.byId.get(item.id))
  const rows = variationRows(heard, m)
  assert.equal(rows.length, 3)
  const player = host(heard)
  for (const key of [48, 52, 55, 60]) {
    player.on(key, 'voice' + key)
    player.run(2)
    const info = player.info()
    assert.equal(info.x[m.id], 0)
    assert.equal(info.x[own.id], -0.75)
  }
  assert.deepEqual(s.p, before)
})

test('trimming a position plays throughout the drag and leaves one undo step', () => {
  const { p, b, m } = voice('rotate')
  const pitch = route(p, m, b.sources[0], 'cents', 10)
  const s = new Session(p)
  const link = s.byId.get(pitch.id)
  const scale = stepScale(s, link)
  const trim = stepParameter(
    s,
    link,
    'offset3',
    () => scale,
    () => {}
  )
  trim.set(scale.read(0), true)
  trim.begin()
  for (const ct of [1, 3, -2]) {
    trim.set(trim.parse(ct + ' ct'))
    assert.equal(s.byId.get(m.id).offset3, 10 * ct)
    assert.equal(s.state.past.length, 0)
  }
  trim.end()
  assert.equal(s.state.past.length, 1)
  trim.begin()
  trim.set(trim.parse('4 ct'))
  trim.end(true)
  assert.equal(s.byId.get(m.id).offset3, -20)
  assert.equal(s.state.past.length, 1)
  s.undo()
  assert.equal(s.byId.get(m.id).offset3, 0)
})

test('Held keeps a chord in place while a finger moves, even through release tails', () => {
  const { p, b, m } = voice('held')
  const s = host(validate(p))
  const now = () => read(s, m, b.amp)
  s.on(48, 'root')
  assert.deepEqual(now(), [0, 1, -0.5])
  s.on(52, 'third')
  s.on(55, 'fifth')
  assert.deepEqual(now(), [2, 7, 0])
  s.off('third')
  assert.deepEqual(now(), [2, 5, 0])
  s.on(53, 'fourth')
  assert.deepEqual(now(), [1, 7, 0.25])
  assert.equal(s.info().count, 4)

  s.off('root')
  s.off('fourth')
  s.off('fifth')
  s.on(50, 'new')
  assert.deepEqual(now(), [0, 1, -0.5])
})

test('Rotate skips held positions and keeps independent rows aligned through a length edit', () => {
  const { p, m, b } = voice('rotate')
  const other = addMod(p, 'variation', 'Colour', { order: mode('rotate'), slots: 3 })
  route(p, other, b.sources[0], 'cents', 5)
  const s = host(validate(p))
  s.on(48, 'root')
  for (const [four, three] of [
    [1, 1],
    [2, 2],
    [3, 1],
    [1, 2],
    [2, 1]
  ]) {
    s.on(60, 'tap')
    const [step, mask] = read(s, m, b.amp)
    assert.deepEqual([step, mask, s.info().steps[other.id]], [four, 1 | (1 << four), three])
    s.off('tap')
  }
  s.change(other, 'slots', 4)
  s.on(67, 'fifth')
  assert.deepEqual(read(s, m, b.amp), [3, 9, 0.75])
  assert.equal(s.info().steps[other.id], 3)
  s.off('root')
  s.on(48, 'bass')
  assert.deepEqual(read(s, m, b.amp), [0, 9, -0.5])
})

test('automatic comparison notes borrow the next attack without advancing it', () => {
  const { p, b, m } = voice('rotate')
  const osc = b.sources[0]
  route(p, 'random', osc, 'cents', 9)
  const s = host(validate(p))
  const attack = (whenIdle) => {
    s.on(48, 'press', 110, { whenIdle })
    const [step] = read(s, m)
    const cents = s.info().controls[osc.id][fields.osc.indexOf('cents')]
    s.off('press')
    return [step, cents]
  }

  assert.equal(attack(false)[0], 0)
  const preview = attack(true)
  assert.equal(preview[0], 1)
  assert.ok(Number.isFinite(preview[1]))
  assert.deepEqual(attack(true), preview)
  assert.deepEqual(attack(false), preview)
  const [step, cents] = attack(false)
  assert.equal(step, 2)
  assert.notEqual(cents, preview[1])
})

test('a full rotation shares a position without cutting the old note', () => {
  const { p, m, b } = voice('rotate')
  m.slots = 2
  const s = host(p)
  s.on(48, 'bass')
  s.on(60, 'middle')
  s.on(67, 'high')
  assert.deepEqual(read(s, m, b.amp), [0, 3, -0.5])
  assert.equal(s.info().count, 3)
  s.off('bass')
  s.off('middle')
  s.on(60, 'tap')
  assert.deepEqual(read(s, m, b.amp), [1, 3, 0.25])
})

test('Cycle advances once per fresh attack, keeps its place through legato and reads live edits', () => {
  const { p, m, b } = voice('cycle')
  p.main.mode = 2
  const s = host(p)
  const now = () => read(s, m, b.amp)
  s.on(48, 'low')
  s.on(53, 'high')
  assert.deepEqual(now(), [0, 1, -0.5])
  s.change(m, 'offset1', 50)
  assert.deepEqual(now(), [0, 1, 0.5])
  s.off('high')
  assert.deepEqual(now(), [0, 1, 0.5])
  s.off('low')
  s.run(40)

  for (const i of [1, 2, 3, 0]) {
    s.on()
    assert.equal(now()[0], i)
    s.off()
    s.run(40)
  }
})

test('Key assigns the same value in every octave for twelve steps, independent of glide', () => {
  const { p, m, b } = voice('key')
  Object.assign(p.main, { mode: 2, glide: 850 })
  m.slots = 12
  const s = host(p)
  for (const key of [60, 74, 37, 49, 99]) {
    s.on(key, 'k' + key)
    assert.equal(read(s, m, b.amp)[0], key % 12)
  }
  s.change(m, 'on', 0)
  assert.deepEqual(read(s, m, b.amp), [undefined, undefined, 0])
})

test('Cycle follows the pad through stroke changes, unrelated hits and MIDI key swaps', () => {
  const p = build('Hands', 'Drum')
  const rim = addPad(p, 'Rim', 43)
  const kick = addPad(p, 'Kick', 48)
  for (const pad of p.pads) addPart(p, 'osc', 'Tone', pad.id)
  const m = addMod(p, 'variation', 'Side')
  const s = host(validate(p))
  let serial = 0
  function hit(pad, alt = false) {
    s.on(48, 'key' + serial++, 103, { pad: pad.id, alt })
    return read(s, m)[0]
  }
  assert.deepEqual([hit(rim), hit(kick), hit(rim, true), hit(rim), hit(kick)], [0, 0, 1, 0, 1])
  ;[rim.key, kick.key] = [kick.key, rim.key]
  s.post({ type: 'program', patch: validate(p), restart: false })
  assert.deepEqual([hit(rim), hit(kick)], [1, 0])
})

test('route travel follows just the active steps, including the ends of a sixteen-step row', () => {
  const { m } = voice('held')
  assert.deepEqual(sourceRange(null, m), [-0.5, 0.75])
  m.slots = 2
  assert.deepEqual(sourceRange(null, m), [-0.5, 0.25])
  m.slots = 16
  assert.deepEqual(sourceRange(null, m), [-1, 1])
})

test('a held offset entered in cents and a cutoff in note names edit one shared step', () => {
  const { p, b, m } = voice('held')
  const osc = b.sources[0]
  const filter = insert(p, b, 'filter', { cut: 220 })
  const lean = addMod(p, 'macro', 'Lean', { value: 80 })
  const fine = route(p, m, osc, 'cents', 10, lean, { viaAmount: 50 })
  const cut = route(p, m, filter, 'cut', 24)
  const s = new Session(p)
  const current = s.byId.get(m.id)
  const pitch = stepScale(s, s.byId.get(fine.id))
  const freq = stepScale(s, s.byId.get(cut.id))
  assert.equal(pitch.format(pitch.read(-50)), '-4.5 ct')
  s.update(current, 'offset1', pitch.write(pitch.parse('4.5 ct')))
  assert.equal(current.offset1, 50)
  assert.equal(freq.format(freq.read(current.offset1)), '440 Hz')
  const chord = freq.runs(4).find((row) => row.name === 'Minor triad')
  assert.deepEqual(chord.steps, [-5, 0, 3, 7])
  for (const [i, raw] of chord.raw.entries()) {
    assert.ok(Math.abs(freq.value(freq.read(raw)) - 220 * 2 ** (chord.steps[i] / 12)) < 1e-6)
  }
  assert.deepEqual(pitch.runs(4), [])
  s.update(current, 'offset1', freq.write(freq.parse('A2')))
  assert.equal(current.offset1, -50)
  assert.equal(s.byId.get(filter.id).cut, 220)
  s.undo()
  assert.equal(s.byId.get(m.id).offset1, 50)
})

test('negative depth, curved responses and target limits leave other steps intact', () => {
  const p = build('Trim')
  addPart(p)
  const s = new Session(p)
  const osc = s.group[0].sources[0]
  const link = s.addModulation('variation', osc.id, 'cents')
  const m = s.byId.get(link.from)
  assert.equal(m.order, mode('held'))
  s.update(link, 'amount', -8)
  for (const scale of [0, 1, 2]) {
    s.update(link, 'scale', scale)
    for (const curve of [-100, 0, 100]) {
      s.update(link, 'curve', curve)
      const lane = stepScale(s, link)
      for (const raw of [-100, -70, 0, 37, 100]) {
        assert.ok(Math.abs(lane.write(lane.read(raw)) - raw) < 1e-8)
      }
    }
  }
  s.update(osc, 'cents', 99)
  const lane = stepScale(s, link)
  assert.equal(lane.value(lane.read(100)), 100)
  assert.equal(lane.write(Number(lane.zero.toPrecision(13))), 0)
  assert.ok(lane.read(100) > 100)
  assert.ok(lane.parse('2 ct') > 100)
  s.update(m, 'offset1', lane.write(lane.parse('-3 ct')))
  assert.equal(lane.format(lane.read(m.offset1)), '-3 ct')
  assert.equal(m.offset2, 100)
  s.update(link, 'amount', 0)
  assert.ok(stepScale(s, link).idle)
})

test('hits follow the selected pad even when two pads use the same row', () => {
  const p = build('Sticks', 'Drum')
  const left = addPad(p, 'Rim', 41)
  const right = addPad(p, 'Bell', 43)
  const shell = addPart(p, 'osc', 'Shell', left.id)
  const bell = addPart(p, 'osc', 'Tone', right.id)
  const m = addMod(p, 'variation', 'Hands')
  const a = route(p, m, shell.amp, 'pan', 30)
  const b = route(p, m, bell.amp, 'pan', -30)
  const s = new Session(p)
  s.select(left.id)
  assert.deepEqual(
    voiceLinks(s, m).map((l) => l.id),
    [a.id]
  )
  s.select(right.id, 'B')
  assert.deepEqual(
    voiceLinks(s, m).map((l) => l.id),
    [b.id]
  )
})

test('a new stroke cycles at local depth, before velocity scales each hit', () => {
  const p = build('Strokes', 'Drum')
  const pad = addPad(p, 'Rim', 41)
  const b = addPart(p, 'osc', 'Shell', pad.id)
  const s = new Session(p)
  s.select(pad.id, 'B')
  const link = s.addModulation('variation', b.amp.id, 'pitch')
  assert.equal(s.byId.get(link.from).order, mode('cycle'))
  s.update(link, 'amount', 3)
  link.via = 'velocity'
  const lane = stepScale(s, link)
  assert.ok(lane.beforeVia)
  assert.equal(lane.write(lane.parse('150 ct')), 50)
  s.select(pad.id, 'A')
  assert.equal(s.val(link, 'on'), 0)
  assert.equal(stepScale(s, link).format(50), '+0.1 st')
})
