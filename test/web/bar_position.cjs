'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { math } = require('./setup.cjs')
const { stepCells } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addMod, addPad, addPart, insert, route } = require('../../src/editor/model/compose.js')
const { contact } = require('../../src/editor/model/contact.js')
const { hitResponse } = require('../../src/editor/model/hit_choices.js')
const { barCentre } = require('../../src/editor/model/bar_position.js')
const { hearBarStep } = require('../../src/editor/model/bar_strike.js')
const { barTuning } = require('../../src/editor/model/resonator.js')
const { pitchRows } = require('../../src/editor/model/pitch_rows.js')
const { Session } = require('../../src/editor/model/session.js')
const { stepScale } = require('../../src/editor/model/step_scale.js')

function instrument(kind = 'steps') {
  const p = build('Bars')
  const part = addPart(p, 'contact')
  const body = insert(p, part, 'body', {
    mode: 2,
    strikeMap: 2,
    tune: math.hz(60),
    position: 0,
    mallet: 0
  })
  const pitches = [0, 7, 3, 10, 12, 15, 19, 14]
  body.modes.cents = barTuning(body.modes, math.resonances(body)).phrase(pitches).cents
  const hand = addMod(p, kind, 'Hand', { slots: 4 })
  const change = route(p, hand, body, 'position', 100, '', { curve: 43, scale: 2 })
  const s = new Session(p)
  const link = s.byId.get(change.id)
  return { s, link, body: s.byId.get(body.id), hand: s.byId.get(hand.id) }
}

test('the hand borrows the tuned notes and can lend its own playing order', () => {
  const { s, link, hand, body } = instrument()
  const scale = stepScale(s, link)
  assert.equal(scale.stops.length, 8)
  for (const [i, name] of ['C4', 'G4', 'D#4', 'A#4', 'C5', 'D#5', 'G5', 'D5'].entries()) {
    const y = scale.snap(-100 + (200 * i) / 7)
    assert.equal(scale.value(y), barCentre(i))
    assert.equal(scale.format(y), name)
    assert.equal(scale.parse(name), y)
  }
  assert.equal(scale.value(scale.parse('12.5%')), 12.5)
  assert.ok(Number.isNaN(scale.parse('B4')))
  for (const [i, name] of ['C4', 'Eb4', 'G4', 'C4'].entries())
    s.update(hand, stepCells[i], scale.write(scale.parse(name)))
  assert.deepEqual(pitchRows(s, body), [{ name: 'Hand', pitches: [0, 3, 7, 0] }])
  s.update(body, 'tune', math.hz(62))
  assert.equal(stepScale(s, link).format(-100), 'D4')
  s.update(body, 'strikeMap', 0)
  assert.equal(stepScale(s, link).semitones, null)
})

test('bipolar travel stops at reachable bars and leaves a single bar continuous', () => {
  const { s, link, body } = instrument('variation')
  s.update(body, 'position', 25)
  s.update(link, 'amount', -12.5)
  const scale = stepScale(s, link)
  assert.deepEqual(
    scale.stops.map((y) => scale.format(y)),
    ['G4', 'D#4']
  )
  assert.ok(Number.isNaN(scale.parse('C4')))
  assert.equal(scale.format(scale.snap(100)), 'D#4')
  s.update(link, 'amount', -1)
  s.update(body, 'position', 18)
  const fine = stepScale(s, link)
  assert.equal(fine.stops, undefined)
  assert.equal(fine.snap(45), 45)
})

test('a hand can borrow an order without changing the tuning or inventing a missing pitch', () => {
  const { s, link, hand, body } = instrument()
  const before = structuredClone(body.modes)
  const lane = stepScale(s, link)
  const phrases = [
    { name: 'Leap', pitches: [0, -5, -2] },
    { name: 'Unreachable', pitches: [0, 6, 3] },
    { name: 'Same notes', pitches: [12, 7, 10] }
  ]
  const rows = lane.runs(hand.slots, phrases)
  assert.deepEqual(
    rows.map((r) => r.name),
    ['Leap', 'Low to high', 'High to low']
  )
  assert.deepEqual(rows[0].steps, ['C5', 'G4', 'A#4', 'C5'])
  assert.deepEqual(rows[1].steps, ['C4', 'D#4', 'G4', 'A#4'])
  assert.deepEqual(rows[2].steps, ['G5', 'D#5', 'D5', 'C5'])
  for (const { steps, raw } of rows) {
    assert.deepEqual(
      raw.map((v) => lane.format(lane.read(v))),
      steps
    )
    assert.ok(raw.every((v) => v >= 0 && v <= 100))
  }
  s.update(link, 'amount', 25)
  assert.equal(
    stepScale(s, link)
      .runs(4, phrases)
      .some((r) => r.name === 'Leap'),
    false
  )
  assert.deepEqual(body.modes, before)
})

test('written notes follow the pad, the part and the tuning of the struck body', () => {
  const p = build('Chimes', 'Drum')
  const pad = addPad(p, 'Top', 36)
  pad.note = 62
  p.main.tune = 1
  const part = addPart(p, 'contact', 'Sticks', pad.id, {}, { pitch: 3 })
  const m = insert(p, part, 'body', { tune: math.hz(60), strikeMap: 2, position: 0, interval: 7 })
  const link = route(p, addMod(p, 'steps'), m, 'position', 100)
  const s = new Session(p)
  const first = () => stepScale(s, s.byId.get(link.id)).format(-100)
  const body = s.byId.get(m.id)
  assert.equal(first(), 'F#4')
  s.update(body, 'key', 0)
  assert.equal(first(), 'C4')
  s.update(body, 'aim', 100)
  assert.equal(first(), 'G4')
})

test('a held note choice sounds its own delayed tap or ridge without editing the hand', () => {
  for (const clock of [0, 1]) {
    const p = build('Two taps')
    const contacts = [65, 310].map((at, i) => ({ ...contact.make(), at, level: i ? 46 : 90 }))
    const part = addPart(p, 'contact', 'Felt', '', { contacts, clock })
    const b = insert(p, part, 'body', { position: 0, strikeMap: 2 })
    const s = new Session(p)
    const input = s.byId.get(part.sources[0].id)
    const link = hitResponse(s, input, 'steps', b.id, 'position').commit()
    const row = s.byId.get(link.from)
    const before = structuredClone(s.p)
    const value = barCentre(4)
    const { patch, key } = hearBarStep(s, row, stepCells[1], value)
    assert.equal(key, 60)
    const tap = patch.parts[0].sources[0]
    assert.equal(tap.clock, 0)
    assert.deepEqual(
      tap.contacts.filter((p) => p.level).map((p) => [p.level, p.at]),
      [[46, 0]]
    )
    assert.equal(patch.mods[0].offset1, value)
    assert.equal(patch.mods[0].offset2, value)
    assert.deepEqual(s.p, before)
  }
})

test('a new mallet plays across the bars in one edit without retuning the body', () => {
  const p = build('Mallet')
  const points = Array.from({ length: 5 }, (_, i) => ({ ...contact.make(), at: 75 * i }))
  const part = addPart(p, 'contact', 'Felt', '', { contacts: points })
  const b = insert(p, part, 'body', { position: 30, strikeMap: 2 })
  const s = new Session(p)
  const body = s.byId.get(b.id)
  const choose = (amount) =>
    hitResponse(s, s.byId.get(part.sources[0].id), 'steps', b.id, 'position', amount)
  const trial = choose().hear().patch
  assert.equal(s.p.links.length, 0)
  const link = choose().commit()
  assert.deepEqual(trial.mods, s.p.mods)
  assert.deepEqual(trial.links, s.p.links)
  const positions = (link) => {
    const row = s.byId.get(link.from)
    const lane = stepScale(s, link)
    return stepCells
      .slice(0, row.slots)
      .map((k) => Number(lane.value(lane.read(row[k])).toFixed(7)))
  }
  assert.equal(s.byId.get(link.from).order, 1)
  assert.equal(s.val(body, 'position'), 30)
  assert.deepEqual(positions(link), [0, 2, 4, 5, 7].map(barCentre))
  s.undo()
  assert.equal(s.p.mods.length, 0)
  assert.equal(s.p.links.length, 0)
  const small = choose(11).commit()
  assert.equal(small.amount, 11)
  assert.ok(positions(small).every((v) => v >= 19 && v <= 41))
  s.undo()
  const edge = s.byId.get(b.id)
  s.update(edge, 'position', 100)
  const sweep = s.addModulation('steps', b.id, 'position')
  assert.deepEqual(positions(sweep), [7, 6, 5, 4, 3, 2, 1, 0].map(barCentre))
})
