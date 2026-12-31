'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play, difference } = require('./support/stereo.cjs')
const { addPart } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { copy } = require('../../src/editor/model/patch.js')
const { oscillators } = require('../../src/knf/patch/catalog.js')

function stack(kind = 'osc', unison = 5) {
  const p = build('Stack')
  const part = addPart(
    p,
    kind,
    'Tone',
    '',
    { unison, width: 41, level: 65, phase: 29, scatter: 62 },
    { a: 1, s: 100, r: 30 }
  )
  return { p, src: part.sources[0] }
}

test('A reset offset moves only the chosen member, after its current note', () => {
  const { p, src } = stack()
  const reference = play(copy(p))
  const render = play(p)
  const first = render(232)
  const before = first.info().launch[src.id]
  reference(232)
  first.post({ type: 'panel', changes: [{ id: src.id, key: 'waveStart1', value: 25 }] })
  const held = render(500)
  const clean = reference(500)
  assert.deepEqual(held.samples, clean.samples)
  assert.deepEqual(held.right, clean.right)
  first.post({ type: 'on', key: 50, v: 110, id: 'next' })
  const after = render(32).info().launch[src.id]
  assert.deepEqual(
    after,
    before.map((phase, i) => (i === 1 ? (phase + 0.25) % 1 : phase))
  )
})

test('Individual starts shape both sides of an even stack on each oscillator', () => {
  for (const kind of oscillators) {
    const { p, src } = stack(kind, 2)
    const render = () => play(copy(p))(512)
    const first = render()
    src.waveStart0 = 41
    assert.deepEqual(render().samples, first.samples)
    src.waveStart1 = 50
    const next = render()
    assert.ok(difference(next.samples, first.samples) > 0.0001, kind)
    src.doubleStart2 = 83
    assert.ok(difference(render().right, next.right) > 0.0001, kind)
  }
})

test('The divide clock can move independently on a single oscillator', () => {
  const { p, src } = stack('osc', 1)
  src.sub = 52
  const reference = play(copy(p))(512)
  src.divideStart0 = 47
  const shifted = play(p)(512)
  assert.ok(difference(shifted.samples, reference.samples) > 0.001)
  assert.deepEqual(shifted.info().launch, reference.info().launch)
})
