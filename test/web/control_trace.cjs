'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
require('./setup.cjs')
const { fields } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert, addPad, route } = require('../../src/editor/model/compose.js')
const { Session } = require('../../src/editor/model/session.js')
const { controlTrace, traceView } = require('../../src/editor/model/control_trace.js')

test('a held cursor reads the played stroke even while new readings replace the live trace', () => {
  const p = build('Rim', 'Drum')
  const pad = addPad(p, 'Rim', 48)
  const part = addPart(p, 'osc', 'Hit', pad.id)
  const target = insert(p, part, 'filter', { cut: 400 })
  const link = route(p, 'pressure', target, 'cut', 12)
  const scope = pad.id + 'B'
  p.local[scope] = { [target.id + '.cut']: 600 }
  const s = new Session(p)
  s.select(pad.id, 'B')
  const trace = controlTrace(s, target, 'cut', [link], 1)
  const scale = trace.scale()
  assert.equal(scale(600), 0)
  assert.equal(scale(1200), 1)

  function reading(seconds, amount) {
    const input = []
    input[fields.filter.indexOf('cut')] = 600 * 2 ** (amount / 12)
    return {
      seconds,
      scope,
      controls: { [target.id]: input },
      contributions: { [link.id]: amount }
    }
  }
  assert.equal(trace.at(0.2), undefined)
  assert.ok(trace.add(reading(1, 12)))
  assert.ok(trace.add(reading(1.25, 0)))
  assert.equal(trace.add(reading(1.25, 0)), false)
  const held = trace.frames.slice()
  assert.equal(trace.at(0.8).actual, 1200)
  assert.equal(trace.at(0.9).actual, 600)
  assert.equal(trace.add({ ...reading(1.5, 5), scope: pad.id + 'A' }), true)
  assert.equal(trace.playing, false)
  assert.equal(trace.at(1).actual, 600)
  trace.add(reading(2.5, 4))
  assert.equal(trace.frames.length, 1)
  assert.deepEqual(trace.at(-1, held), {
    time: 1,
    actual: 1200,
    base: 600,
    amounts: [12],
    separated: true
  })
  assert.deepEqual(trace.at(3).amounts, [4])
  trace.add(reading(0.2, 8))
  assert.equal(trace.frames.length, 1)
  assert.equal(trace.playing, true)
})

test('an onset remains inspectable after sustain, source navigation and another chord', () => {
  const p = build('Keys')
  const part = addPart(p)
  const filter = insert(p, part, 'filter', { cut: 400 })
  const depth = route(p, 'velocity', filter, 'cut', 24)
  const pressure = route(p, 'pressure', filter, 'cut', 12)
  const session = new Session(p)
  const focus = { to: filter.id, key: 'cut' }
  const visit = (links = [depth, pressure]) => traceView(session, filter, 'cut', links, focus)
  let view = visit()
  function sample(seconds, age, hit, touch) {
    const control = []
    control[fields.filter.indexOf('cut')] = 400 * 2 ** ((hit + touch) / 12)
    view.history.add({
      seconds,
      timing: { [part.id]: { age } },
      controls: { [filter.id]: control },
      contributions: { [depth.id]: hit, [pressure.id]: touch }
    })
  }

  sample(1.01, 10, 12, 0)
  sample(1.15, 150, 6, 0)
  sample(3, 2000, 0, 9)
  assert.equal(view.frames.length, 1)
  view.follow(true)
  assert.equal(view.frames.length, 2)
  assert.equal(view.position(view.frames[1]), 0.5)
  view.pin(view.at(0))
  assert.deepEqual(view.selected.amounts, [12, 0])
  assert.equal(view.selected.actual, 800)

  view = visit()
  sample(4.01, 10, 3, 0)
  sample(4.02, 3020, 0, 4)
  assert.equal(view.selected.actual, 800)
  assert.equal(view.frames.length, 2)
  view.follow()
  assert.deepEqual(
    view.frames.map((f) => f.amounts),
    [[3, 0]]
  )
  view.follow(false)
  assert.deepEqual(view.frames.at(-1).amounts, [0, 4])
  assert.equal(view.frames.at(-1).separated, true)
  assert.equal(visit([pressure, depth]).frames.length, 0)
})
