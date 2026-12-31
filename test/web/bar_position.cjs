'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { math } = require('./setup.cjs')
const { stepCells } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addMod, addPart, insert, route } = require('../../src/editor/model/compose.js')
const { barCentre } = require('../../src/editor/model/bar_position.js')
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
