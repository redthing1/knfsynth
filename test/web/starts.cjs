'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play, difference } = require('./support/stereo.cjs')
const { Session } = require('../../src/editor/model/session.js')
const { media, validate } = require('../../src/editor/model/material.js')
const {
  rememberStarts,
  lastStarts,
  keepStarts,
  startVoices,
  arrangeStarts
} = require('../../src/editor/model/starts.js')
const { addPad, addPart } = require('../../src/editor/model/compose.js')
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

test('Keep recovers a free attack with both companion clocks, without baking in Scatter or Phase', () => {
  const { p, src } = stack()
  Object.assign(src, { restart: 3, sub: 35, detune: 22, width: 46 })
  const s = new Session(p)
  const source = s.byId.get(src.id)
  const playStack = play(p)
  const { post } = playStack(1000)
  post({ type: 'off', id: 'hit' })
  playStack(28000)
  post({ type: 'on', key: 48, v: 109, id: 'new' })
  const attack = playStack(1024)
  const info = attack.info()
  rememberStarts(s, info)
  const played = lastStarts(s, source)
  keepStarts(s, source)
  assert.equal(source.restart, 0)
  assert.equal(source.phase, src.phase)
  assert.equal(source.scatter, src.scatter)
  const opened = media.open(validate(s.p)).patch
  const replay = play(opened)(1024)
  assert.deepEqual(replay.info().starts[src.id], played)
  assert.ok(difference(attack.samples, replay.samples) < 0.001)
  assert.ok(difference(attack.right, replay.right) < 0.001)
  rememberStarts(s, replay.info())
  assert.equal(s.state.past.length, 1)
  s.undo()
  assert.equal(s.byId.get(src.id).restart, 3)
  assert.deepEqual(lastStarts(s, s.byId.get(src.id)), played)
  s.compare(1)
  assert.equal(lastStarts(s, s.byId.get(src.id)), undefined)
})

test('An older ringing note, a preview and an isolated member leave the latest attack intact', () => {
  const { p, src } = stack('table', 4)
  src.restart = 1
  const s = new Session(p)
  const render = play(p)
  const { info, post } = render(300)
  const first = info()
  post({ type: 'on', key: 63, v: 118, id: 'bright' })
  const second = render(128).info()
  rememberStarts(s, second)
  assert.notDeepEqual(second.starts, first.starts)
  rememberStarts(s, { ...first, seconds: first.seconds + 1, preview: true })
  s.setMonitor(src.id, 'member')
  rememberStarts(s, { ...first, seconds: first.seconds + 2 })
  s.setMonitor()
  const timing = first.timing[p.parts[0].id]
  timing.age += 3000
  rememberStarts(s, { ...first, seconds: first.seconds + 3 })
  const source = s.byId.get(src.id)
  assert.deepEqual(lastStarts(s, source), second.starts[src.id])
  s.update(source, 'unison', 2)
  assert.equal(lastStarts(s, source), undefined)
  s.update(source, 'unison', 4)
  keepStarts(s, source)
  assert.deepEqual(
    play(s.p)(512)
      .info()
      .starts[src.id].map((p) => p.main),
    second.starts[src.id].map((p) => p.main)
  )
})

test('A kept strike and an arrangement of starts stay local to their drum stroke', () => {
  const p = build('Hits', 'Drum')
  const pad = addPad(p, 'Skin', 43)
  const part = addPart(p, 'osc', 'Head', pad.id, { restart: 1, unison: 4 })
  const s = new Session(p)
  const m = s.byId.get(part.sources[0].id)
  const scope = pad.id + 'B'
  const positions = [0.25, 0.5, 0.75, 0].map((main) => ({ main, side: 0.75, sub: 0.25 }))
  rememberStarts(s, {
    scope,
    count: 1,
    starts: { [m.id]: positions },
    timing: { [part.id]: { age: 32 } },
    seconds: 1
  })
  s.select(pad.id, 'A')
  assert.equal(lastStarts(s, m), undefined)
  s.select(pad.id, 'B')
  keepStarts(s, m)
  assert.equal(s.val(m, 'restart'), 0)
  assert.equal(s.val(m, 'waveStart1'), 25)
  const voices = startVoices(4)
  arrangeStarts(s, m, 'main', voices[1], 'Space')
  assert.deepEqual(
    voices.map((v) => s.val(m, v.starts.main)),
    [25, 50, 75, 0]
  )
  arrangeStarts(s, m, 'main', voices[1], 'Align')
  assert.deepEqual(
    voices.map((v) => s.val(m, v.starts.main)),
    [50, 50, 50, 50]
  )
  arrangeStarts(s, m, 'main', voices[1], 'Reset')
  assert.deepEqual(
    voices.map((v) => s.val(m, v.starts.main)),
    [0, 0, 0, 0]
  )
  assert.equal(s.val(m, 'doubleStart1'), 75)
  s.select(pad.id, 'A')
  assert.equal(s.val(m, 'restart'), 1)
  assert.equal(s.val(m, 'doubleStart1'), 13)
})
