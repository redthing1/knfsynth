'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { host } = require('./support/host.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPad, addPart } = require('../../src/editor/model/compose.js')
const { Session } = require('../../src/editor/model/session.js')
const { copy } = require('../../src/editor/model/patch.js')
const { listenLayer } = require('../../src/editor/model/choices.js')
const { padVelocity } = require('../../src/editor/model/velocity.js')
const { ranges } = require('../../src/editor/model/ranges.js')
const { envelopeTimes } = require('../../src/editor/model/timing.js')
const { timeHandles, timeTarget, timeChange } = require('../../src/editor/model/time_handles.js')

test('a layered pad can be heard whole, alone and by subtraction with the same stroke', () => {
  const p = build('Hit', 'Drum')
  const pad = addPad(p, 'Hit', 48)
  const body = addPart(p, 'osc', 'Body', pad.id, {}, { pan: -100 })
  const air = addPart(p, 'noise', 'Air', pad.id, {}, { pan: 100 })
  p.local[pad.id + 'B'] = { [body.id + '.on']: 1, [body.amp.id + '.level']: -10 }
  const s = new Session(p)
  s.select(pad.id, 'B')
  s.solo = air.id
  const original = copy(s.p)
  const audio = host(s.p)
  function hear(trial) {
    const { patch, solo, scope } = trial
    assert.equal(scope, 'B')
    const velocity = padVelocity(pad, true)
    const [hit] = ranges.preview(trial, pad.key, velocity, true)
    assert.equal(hit.v, velocity)
    audio.post({ type: 'program', patch, solo, restart: true })
    audio.on(hit.key, 'tap', hit.v, { pad: pad.id, alt: true })
    return audio.render(4096).map((channel) => channel.some((v) => Math.abs(v) > 1e-4))
  }
  assert.deepEqual(hear(listenLayer(s)), [true, true])
  assert.deepEqual(hear(listenLayer(s, body)), [true, false])
  assert.deepEqual(hear(listenLayer(s, body, true)), [false, true])
  assert.equal(s.solo, air.id)
  assert.equal(s.scope, 'B')
  assert.deepEqual(s.p, original)
})

test('hold is measured after onset and before stretching, even when it interrupts decay', () => {
  const m = { kind: 'amp', wait: 8, duration: 150, a: 12, d: 200, s: 0, r: 20, length: 80, gate: 0 }
  const settings = () => envelopeTimes(m, (k) => m[k] ?? 0, 200)
  const grips = () => timeHandles(settings(), 400, true)
  assert.equal(settings().gate, 128)
  const points = grips()
  assert.equal(points.d, undefined)
  assert.equal(points.length[0], 128 / 400)
  assert.equal(points.r[0], 158 / 400)
  for (const [key, [x, y]] of Object.entries(points)) {
    assert.equal(timeTarget(points, { x, y, w: 320, h: 56 }), key)
  }
  assert.equal(timeChange(settings(), 'wait', 12), 20)
  assert.equal(timeChange(settings(), 'length', 30), 100)
  m.length = timeChange(settings(), 'length', 210)
  assert.equal(settings().gate, 338)
  assert.equal(grips().d[0], 326 / 400)
  assert.equal(grips().r, undefined)
  assert.equal(timeHandles(settings(), 125, true).length, undefined)
  assert.equal(timeHandles(settings(), 400, false).length, undefined)
})
