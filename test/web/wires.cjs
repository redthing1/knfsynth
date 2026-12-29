'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { engine, renderNote } = require('./setup.cjs')
const { fields } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const {
  addPad,
  addPart,
  addSource,
  publish,
  remove,
  route
} = require('../../src/editor/model/compose.js')
const { extensionChoice, feedChoice } = require('../../src/editor/model/choices.js')
const { addWire, canFeed, quickWire } = require('../../src/editor/model/oscillators.js')
const { copy, incoming } = require('../../src/editor/model/patch.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')

test('one oscillator drives two pitches and only the left input responds to pressure', () => {
  const p = build('Split')
  const part = addPart(p, 'osc', 'Pair', '', { level: 0, shape: 0 })
  const [driver] = part.sources
  const left = addSource(p, part, 'osc', { ratio: 2, pan: -100 })
  const right = addSource(p, part, 'osc', { ratio: 1.5, pan: 100 })
  const a = addWire(p, part, driver, left, { depth: 12 })
  const b = addWire(p, part, driver, right, { link: 2, depth: 100 })
  route(p, 'pressure', a, 'depth', 60)
  route(p, 'wheel', b, 'depth', -30)
  assert.equal(canFeed(part, left, driver), false)
  assert.throws(() => addWire(p, part, driver, right))
  assert.equal(quickWire(part, driver), null)
  assert.equal(quickWire(part, right), b)
  const render = (pressure) => {
    const live = engine(48000)
    live.message({ type: 'program', patch: validate(p), restart: true })
    live.message({ type: 'on', id: 'touch', key: 55, v: 99 })
    live.message({ type: 'keyPressure', id: 'touch', value: pressure })
    const l = new Float32Array(4096),
      r = l.slice()
    live.render(l, r)
    return { l, r, controls: live.info().controls }
  }
  const dry = render(0)
  const pressed = render(1)
  const changed = (x, y) => x.some((v, i) => Math.abs(v - y[i]) > 0.02)
  assert.ok(changed(pressed.l, dry.l))
  assert.deepEqual(pressed.r, dry.r)
  const depth = fields.wire.indexOf('depth')
  assert.equal(pressed.controls[a.id][depth], 72)
  assert.equal(pressed.controls[b.id][depth], 100)
  b.on = 0
  const bypass = render(1)
  assert.ok(changed(pressed.r, bypass.r))
  assert.deepEqual(pressed.l, bypass.l)
  assert.equal(canFeed(part, right, driver), false)
})

test('move either end while keeping an assignment and its host slot', () => {
  const p = build('Retarget')
  const part = addPart(p)
  const [first] = part.sources
  const second = addSource(p, part, 'table')
  const third = addSource(p, part, 'pulse')
  const wire = addWire(p, part, first, second, { depth: 37, link: 4 })
  const sweep = route(p, 'wheel', wire, 'depth', -16)
  publish(p, wire, 1, 'depth')
  const s = new Session(p)
  const [a, b, c] = s.group[0].sources
  const connection = s.byId.get(wire.id)
  const swap = feedChoice(s, c, b, undefined, connection)
  const preview = swap.hear().patch
  assert.equal(connection.from, a.id)
  swap.commit()
  assert.deepEqual(s.p, preview)
  const moved = extensionChoice(s, s.group[0], c, 'osc', false, 4, connection).commit()
  const saved = media.open(media.pack(s.p)).patch
  assert.deepEqual(saved.parts[0].wires, [{ ...wire, from: c.id, to: moved.id }])
  assert.deepEqual(saved.automation, [wire.id + '.depth'])
  assert.deepEqual(incoming(saved, wire.id, 'depth'), [sweep])
  remove(saved, saved.parts[0].sources.at(-1))
  assert.equal(saved.automation, undefined)
  assert.equal(saved.links.length, 0)
  validate(saved)
})

test('a connection added to one stroke starts silent on the other', () => {
  const p = build('Skin', 'Drum')
  const pad = addPad(p, 'Head', 48)
  const part = addPart(p, 'osc', 'Tone', pad.id)
  addSource(p, part, 'osc', { shape: 0, ratio: 3, level: 0 })
  const s = new Session(p)
  s.select(pad.id, 'B')
  const [tone, driver] = s.group[0].sources
  const hit = (alt) => renderNote(s.p, { frames: 2048, keys: [48], pad: pad.id, alt })
  const before = hit(true)
  const op = feedChoice(s, driver, tone, 0)
  const preview = op.hear().patch
  const original = copy(s.p)
  const wire = op.commit()
  assert.deepEqual(s.p, preview)
  assert.equal(wire.on, 0)
  assert.equal(s.val(wire, 'on'), 1)
  assert.deepEqual(hit(false), before)
  assert.notDeepEqual(hit(true), before)
  s.undo()
  assert.deepEqual(s.p, original)
})
