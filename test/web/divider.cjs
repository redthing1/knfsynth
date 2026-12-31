'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { host } = require('./support/host.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { Session } = require('../../src/editor/model/session.js')
const { requires } = require('../../src/editor/model/assignment.js')
const { chain, insert } = require('../../src/editor/model/chain.js')
const { addPad, addPart, route } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { filterPath } = require('../../src/editor/model/filter_path.js')
const { splitInputs } = require('../../src/knf/patch/catalog.js')

const balance = splitInputs.findIndex((mode) => mode.id === 'balance')

function source(level = 55) {
  const p = build('Strike')
  p.main.level = -9
  addPart(p, 'noise', 'Skin', '', { level }, { a: 0.1, s: 100, pan: -52 })
  return p
}

const rms = (audio) => Math.sqrt(audio.reduce((s, x) => s + x * x, 0) / audio.length)

test('Splits rejoin at unity while moving, changing modes and switching back to copies', () => {
  const p = source()
  const dry = play(p)
  const split = insert(p, null, 'parallel')
  const wet = play(p)
  function same(frames) {
    const a = dry(frames),
      b = wet(frames)
    assert.ok(difference(a.samples, b.samples) < 1e-7)
    assert.ok(difference(a.right, b.right) < 1e-7)
    return b.post
  }
  const post = same(197)
  for (const [type, frames] of [
    [1, 314],
    [5, 101],
    [5, 527],
    [6, 503],
    [6, 17],
    [balance, 78],
    [balance, 26],
    [5, 13],
    [2, 23],
    [4, 381],
    [3, 361],
    [4, 23],
    [0, 453],
    [4, 13],
    [5, 21],
    [3, 295],
    [2, 197],
    [4, 371],
    [1, 123],
    [5, 312],
    [0, 170]
  ]) {
    chain.divide(p, split, type)
    post({
      type: 'panel',
      changes: [
        { id: split.id, key: 'type', value: type, scope: '' },
        { id: split.id, key: 'cut', value: 100 + (frames % 10) * 750, scope: '' },
        { id: split.id, key: 'teeth', value: frames, scope: '' },
        { id: split.id, key: 'balance', value: frames % 100, scope: '' },
        ...split.lanes.map((m) => ({ id: m.id, key: 'level', value: m.level, scope: '' }))
      ]
    })
    same(frames)
  }
})

test('Nested splits rejoin at unity with velocity controlling the split point', () => {
  const p = source(),
    b = p.parts[0]
  const dry = play(p)()
  const split = insert(p, b, 'parallel', { type: 1, cut: 120 })
  const other = insert(p, split.lanes[1], 'parallel', { type: 2 })
  route(p, 'velocity', split, 'cut', 18)
  const extra = chain.addPath(p, other, 'Dry', 0)
  const out = play(p)()
  assert.ok(difference(dry.samples, out.samples) < 1e-7)
  const high = play(p, split.lanes[1])()
  const full = play(p, extra)()
  assert.ok(difference(high.samples, full.samples) < 1e-7)
  assert.ok(difference(dry.samples, high.samples) > 0.02)
})

test('A wheel sweeps across both inputs from centre and heads back from B', () => {
  const p = source()
  const part = p.parts[0]
  const split = insert(p, part, 'parallel', { type: balance })
  const body = insert(p, split.lanes[1], 'body', { aim: 50, pickup: 100 })
  const wheel = (m, key) => {
    const { amount, scale } = route(p, 'wheel', m, key)
    return [amount, scale]
  }
  assert.deepEqual(wheel(split, 'balance'), [50, 1])
  assert.deepEqual(wheel(body, 'aim'), [50, 1])
  assert.deepEqual(wheel(body, 'pickup'), [-100, 0])
})

test('Balance sends a short burst to a delay and leaves its return ringing', () => {
  const p = source()
  const split = insert(p, null, 'parallel', { type: balance, balance: 100 })
  const [a, b] = split.lanes
  a.level = 0
  insert(p, b, 'echo', { time: 80, mix: 100, feedback: 0, spread: 0 })
  const run = play(p)
  const { samples, post } = run(960)
  assert.equal(rms(samples), 0)
  post({ type: 'panel', changes: [{ id: split.id, key: 'balance', value: 0, scope: '' }] })
  const echo = run(5760).samples
  assert.equal(rms(echo.subarray(0, 2400)), 0)
  assert.ok(rms(echo.subarray(3000, 3750)) > 0.001)
  assert.ok(rms(echo.subarray(4800)) < 1e-6)
})

test('Attack isolates an onset at different levels and leaves steady noise to Body', () => {
  for (const level of [3, 75]) {
    const p = source(level)
    const split = insert(p, null, 'parallel', { type: 2, window: 26 })
    const [attack, body] = split.lanes.map((m) => play(p, m)().samples)
    assert.ok(rms(attack.subarray(0, 144)) > 5 * rms(body.subarray(0, 144)))
    assert.ok(rms(attack.subarray(8192)) < 0.1 * rms(body.subarray(8192)))
    split.window = 112
    const long = play(p, split.lanes[0])().samples
    assert.ok(rms(long.subarray(900, 1800)) > 2 * rms(attack.subarray(900, 1800)))
  }
})

test('Mid is centred, Side cancels in mono and a third whole input hears both channels', () => {
  const p = source()
  const orig = play(p)()
  const split = insert(p, null, 'parallel', { type: 3 })
  const all = chain.addPath(p, split, 'Original', 0)
  const [mid, side] = split.lanes.map((l) => play(p, l)())
  assert.deepEqual(mid.samples, mid.right)
  assert.ok(rms(side.samples) > 0.001)
  assert.ok(
    difference(
      side.samples,
      side.right.map((x) => -x)
    ) < 1e-7
  )
  const third = play(p, all)()
  assert.deepEqual(orig.samples, third.samples)
  assert.deepEqual(orig.right, third.right)
})

test('Cycles keeps opposite channels together and changes the count at a crossing', () => {
  const p = build('Pair')
  // opposite phases at 220 Hz. their centre is silent throughout.
  for (const [pan, phase] of [
    [-100, 0],
    [100, 50]
  ]) {
    addPart(p, 'osc', 'Tone', '', { shape: 0, width: 0, pitch: 9, phase }, { pan, a: 0.1, s: 100 })
  }
  const split = insert(p, null, 'parallel', { type: 4, every: 3 })
  const dry = play(p, split, 'input')(1600).samples
  const hear = play(p, split.lanes[0])
  const first = hear(550)
  first.post({ type: 'panel', changes: [{ id: split.id, key: 'every', value: 2 }] })
  const next = hear(1050)

  // the edit lands midway through the third cycle, which should finish intact.
  for (let cycle = 1; cycle <= 7; cycle++) {
    for (const phase of [0.25, 0.75]) {
      const i = Math.round(((cycle - 1 + phase) * 48000) / 220)
      const part = i < 550 ? first : next
      const j = i < 550 ? i : i - 550
      const expected = [3, 5, 7].includes(cycle) ? dry[i] : 0
      assert.ok(Math.abs(dry[i]) > 0.01)
      assert.ok(Math.abs(part.samples[j] - expected) < 1e-5)
      assert.ok(Math.abs(part.right[j] + expected) < 1e-5)
    }
  }
})

test('Hold a chord and move the split from each played pitch to a fixed fundamental', () => {
  const p = build('Tracking')
  const b = addPart(p, 'osc', 'Sine', '', { shape: 0, width: 0 }, { a: 0.1, s: 100 })
  const split = insert(p, b, 'parallel', { type: 6, teeth: 1 })
  const audio = host(p)
  audio.post({ type: 'listen', id: split.id, band: 'split 2' })
  audio.on(48)
  audio.on(67, 'b')
  const rest = () => {
    audio.run(340)
    return rms(audio.run(60))
  }
  assert.ok(rest() < 1e-5)
  audio.change(split, 'key', 0)
  assert.ok(rest() > 0.03)
  audio.change(split, 'key', 100)
  assert.ok(rest() < 1e-5)
  audio.change(split, 'teeth', 2)
  assert.ok(rest() > 0.03)
})

test('Opening a narrow split on a held fundamental releases no peak', () => {
  const p = build('Focus')
  const b = addPart(p, 'osc', 'Sine', '', { shape: 0, width: 0 }, { a: 0.1, s: 100 })
  const split = insert(p, b, 'parallel', { type: 6, teeth: 1, q: 100 })
  split.lanes[1].level = 0
  const audio = host(p)
  const peak = () => audio.run(75).reduce((p, x) => Math.max(p, Math.abs(x)), 0)
  audio.on(69)
  audio.run(420)
  const before = peak()
  assert.ok(before > 0.05)
  audio.change(split, 'q', 0)
  assert.ok(Math.abs(peak() / before - 1) < 0.01)
})

test('Hear both sides of a split before any branch takes them', () => {
  for (const type of [5, 6, balance]) {
    const p = source(45)
    const split = insert(p, null, 'parallel', { type })
    for (const lane of split.lanes) {
      lane.input = 0
      lane.level = 0
    }
    const hear = (band) => play(p, split, band)(4096)
    const a = hear('split 1')
    const b = hear('split 2')
    const whole = hear('input')
    for (const key of ['samples', 'right']) {
      assert.ok(rms(a[key]) > 1e-4)
      assert.ok(rms(b[key]) > 1e-4)
      const sum = a[key].map((x, i) => x + b[key][i])
      assert.ok(difference(sum, whole[key]) < 1e-7)
    }
  }
})

test('Setting a split on one stroke respects custom levels and undo', () => {
  const p = build('Kit', 'Drum')
  const pad = addPad(p, 'Metal', 46)
  const b = addPart(p, 'osc', 'Rim', pad.id)
  const split = insert(p, b, 'parallel')
  const [a, z] = split.lanes
  a.input = z.input = 0
  const s = new Session(p)
  s.select(pad.id, 'B')
  const divide = (type) => s.edit('Divide', () => chain.divide(s.p, split, type, s.scopeFor(split)))
  divide(1)
  assert.equal(s.val(a, 'level'), 100)
  assert.equal(s.val(z, 'input'), 2)
  assert.equal(z.input, 0)
  assert.equal(split.type, 0)
  s.update(z, 'level', 67)
  divide(0)
  assert.equal(s.val(z, 'level'), 67)
  s.undo()
  const restored = s.byId.get(split.id)
  assert.equal(s.val(restored, 'type'), 1)
  s.select(pad.id, 'A')
  assert.equal(s.val(restored, 'type'), 0)
  assert.equal(s.val(restored.lanes[0], 'level'), 50)
})

test('Changing the split mode parks the other controls without losing their settings', () => {
  const p = source()
  const stage = insert(p, null, 'parallel', { type: 4, every: 6 })
  const s = new Session(p)
  const need = (key) => requires(s, stage, key)
  assert.equal(need('cut'), 'Bands')
  assert.equal(need('balance'), 'Balance')
  assert.equal(need('window'), 'Attack')
  assert.equal(need('every'), undefined)
  assert.equal(need('q'), 'Stripes')
  chain.divide(p, stage, 5)
  for (const key of ['cut', 'spread', 'q', 'notches']) assert.equal(need(key), undefined)
  chain.divide(p, stage, 6)
  assert.equal(need('q'), undefined)
  assert.equal(need('tune'), undefined)
  assert.equal(need('cut'), 'Bands')
  chain.divide(p, stage, 2)
  assert.equal(need('every'), 'Cycles')
  assert.equal(need('window'), undefined)
  chain.divide(p, stage, 4)
  assert.equal(s.val(stage, 'every'), 6)
})

test('Only a static division has a common scalar filter response', () => {
  const p = source()
  const split = insert(p, null, 'parallel', { type: 1 })
  const f = insert(p, split.lanes[0], 'filter')
  assert.ok(filterPath(p, f))
  chain.divide(p, split, 5)
  assert.ok(filterPath(p, f))
  for (const type of [2, 3, 4]) {
    chain.divide(p, split, type)
    assert.equal(filterPath(p, f), undefined)
  }
})
