'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { fields } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addMod, route, processResponse } = require('../../src/editor/model/compose.js')
const { stepScale } = require('../../src/editor/model/step_scale.js')
const { Session } = require('../../src/editor/model/session.js')
const { play } = require('./support/stereo.cjs')

function keys(input) {
  const p = build('Steps')
  const [osc] = addPart(p).sources
  const change = route(p, input, osc, 'pitch', 12)
  const row = processResponse(p, change, 'steps')
  const pitch = (info) => info.controls[osc.id][fields.osc.indexOf('pitch')]
  return { p, osc, row, change, pitch }
}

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

test('the row reads destination units through either orientation of a bent movement', () => {
  const { p, row, change } = keys('wheel')
  const s = new Session(p)
  const link = s.byId.get(change.id)
  for (const amount of [-12, 12]) {
    s.update(link, 'amount', amount)
    for (const scale of [0, 1, 2]) {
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
