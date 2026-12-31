'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { engine, library, math, renderNote } = require('./setup.cjs')
const { host } = require('./support/host.cjs')
const { amplitude, rate } = require('./support/overlap.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { chain, insert } = require('../../src/editor/model/chain.js')
const { groups } = require('../../src/editor/model/groups.js')
const { filterPath } = require('../../src/editor/model/filter_path.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { copy, signalChain } = require('../../src/editor/model/patch.js')
const { build } = require('../../src/editor/model/create.js')
const { addMod, addPart, remove, route } = require('../../src/editor/model/compose.js')
const {
  insertChoice,
  moveChoice,
  moveToGap,
  pasteChoice
} = require('../../src/editor/model/choices.js')
const { copyInsert, copyParts, paste } = require('../../src/editor/model/transfer.js')
const { Session } = require('../../src/editor/model/session.js')
const { changes } = require('../../src/editor/model/changes.js')

function drivenNote() {
  const p = build('Touch')
  const part = addPart(
    p,
    'osc',
    'Key',
    '',
    { shape: 0, level: 64 },
    { a: 1, d: 1, s: 100, level: -6 }
  )
  const drive = insert(p, part, 'drive', { drive: 16, mix: 100, trim: -2, tone: 15000 })
  return { p, part, drive }
}

test('a new key gives a loud release time to ring when a quiet one can give way', () => {
  const p = build('Tails')
  p.main.voices = 2
  for (const [key, pan] of [[48, -100], [60, 100]]) {
    const part = addPart(p, 'osc', 'Key', '', { shape: 0, width: 0 }, { pan, s: 100, r: 500 })
    part.keyLow = part.keyHigh = key
  }
  const play = (block, keepSoft, velocity) => {
    const a = host(p)
    a.on(48, 'bass', 118)
    a.on(60, 'top', velocity)
    a.render(4608, block)
    a.off('bass')
    if (!keepSoft) a.off('top')
    a.render(297, block)
    // An out-of-range attack makes the two releases easy to hear.
    a.on(71, 'next')
    return a.render(512, block)
  }
  const tail = (x) => x.subarray(128).some((v) => Math.abs(v) > 0.001)
  const released = play(128, false, 22)
  assert.deepEqual(play(37, false, 22), released)
  assert.deepEqual(released.map(tail), [true, false])
  assert.deepEqual(play(128, true, 22).map(tail), [false, true])
  assert.deepEqual(play(128, false, 111).map(tail), [false, true])
})

test('Amp modulation moves without repeating the sidebands at the control rate', () => {
  for (const [key, depth] of [
    ['level', 11],
    ['pan', 95],
    ['s', 45]
  ]) {
    const p = build('Sway')
    const part = addPart(
      p,
      'osc',
      'Tone',
      '',
      { shape: 0, width: 0 },
      { a: 1, d: 1, s: key === 's' ? 50 : 100, level: -14 }
    )
    const lfo = addMod(p, 'lfo', 'Sway', { rate: 8 })
    route(p, lfo, part.amp, key, depth)
    const a = host(p, rate)
    a.on(45)
    const [left] = a.render(rate, 47)
    const side = amplitude(left, 110 + 8)
    const image = amplitude(left, 110 + rate / 64 - 8)
    assert.ok(side > 0.01 && image < side * 0.0002, key)
  }
})

test('Sustain can open again after silence without restarting a held note', () => {
  const p = build('Breath')
  const part = addPart(p, 'osc', 'Tone', '', { shape: 0 }, { a: 1, d: 8, s: 100 })
  const continuous = host(p)
  part.amp.s = 0
  route(p, 'wheel', part.amp, 's', 100)
  const breath = host(p)
  for (const a of [continuous, breath]) a.on(49)
  const [start] = breath.render(5713, 47)
  assert.ok(start.some(Boolean) && !start.subarray(2000).some(Boolean))
  breath.post({ type: 'wheel', value: 1 })
  continuous.render(start.length)
  const [expected] = continuous.render(4096)
  const [heard] = breath.render(4096, 47)
  assert.ok(expected.subarray(3000).some(Boolean))
  assert.deepEqual(heard.subarray(3000), expected.subarray(3000))
})

test('the two velocity gains divide the touch response in dB, including at full velocity', () => {
  const { p, part, drive } = drivenNote()
  const {
    amp,
    sources: [source]
  } = part
  const base = source.level
  const play = (velocity) => renderNote(p, { frames: 4320, keys: [45], velocity })
  for (const velocity of [32, 110, 127]) {
    const gain = math.touch(velocity / 127, p.main.velocity, p.main.floor)
    for (const out of [0, 50, 100]) {
      amp.velocityOut = out
      const actual = play(velocity)
      const before = out === 50 ? Math.sqrt(gain) : out === 0 ? gain : 1
      source.level = base * before
      const expected = play(127).map((x) => (x * gain) / before)
      source.level = base
      assert.ok(difference(actual, expected) < 1e-6)
    }
  }

  chain.move(p, drive, part.fx, 0)
  const after = play(34)
  amp.velocityOut = 0
  assert.deepEqual(play(34), after)
})

test('a ghost note stays quiet through a live velocity move across a host boundary', () => {
  const { p, part, drive } = drivenNote()
  p.main.floor = 0
  p.main.velocity = -100
  function play(block) {
    const live = engine(48000)
    const send = live.message
    send({ type: 'program', patch: p, restart: true })
    send({ type: 'on', id: 'note', key: 45, v: 1 })
    const left = new Float32Array(1024)
    const right = left.slice()
    const run = (from, to) => {
      for (let i = from; i < to; i += block) {
        const end = Math.min(i + block, to)
        live.render(left.subarray(i, end), right.subarray(i, end))
      }
    }
    run(0, 384)
    send({ type: 'panel', changes: [{ id: part.amp.id, key: 'velocityOut', value: 0 }] })
    run(384, left.length)
    return left
  }
  const motion = play(128)
  assert.ok(difference(motion, play(43)) < 1e-7)
  assert.ok(Math.max(...motion.map(Math.abs)) < 0.0005)
  assert.ok(difference(motion.subarray(0, 1023), motion.subarray(1)) < 0.0002)
  drive.on = 0
  const dry = play(43)
  assert.ok(difference(dry, renderNote(p, { frames: 1024, keys: [45], velocity: 1 })) < 1e-7)
})

test('Legato carries the sounding level to the next finger and back', () => {
  const { p, part, drive } = drivenNote()
  p.main.mode = 2
  drive.on = 0
  // Keep pitch and envelope still. Only the strength of the touch changes.
  const play = (rate, block, v) => {
    const a = host(p, rate)
    a.on(45, 'held', 117)
    a.run(257)
    a.on(45, 'soft', v)
    const down = a.render(rate / 100, block)[0]
    a.off('soft')
    return [down, a.render(rate / 100, block)[0]]
  }
  for (const rate of [48000, 96000]) {
    const [ref, tail] = play(rate, 128, 117)
    const gain = (v) => math.touch(v / 127, p.main.velocity, p.main.floor)
    const quiet = (x) => x * (gain(36) / gain(117))
    for (const share of [0, 50, 100]) {
      part.amp.velocityOut = share
      const [down, up] = play(rate, 17, 36)
      assert.ok(Math.abs(down[0] - ref[0]) < 1e-6)
      assert.ok(Math.abs(up[0] - quiet(tail[0])) < 1e-6)
      const end = rate * 0.003
      assert.ok(difference(down.subarray(end), ref.subarray(end).map(quiet)) < 1e-6)
      assert.ok(difference(up.subarray(end), tail.subarray(end)) < 1e-6)
      for (const x of [down, up]) assert.ok(difference(x.subarray(1), x.subarray(0, -1)) < 0.01)
    }
  }
})

test('One short attack can sustain a note on the source side of Amp', () => {
  const p = build('Knock')
  const b = addPart(p, 'contact', 'Tap', '', {}, { wait: 2, a: 1, s: 100, r: 20 })
  const f = insert(p, b, 'transistor', { q: 47, cut: 1040, feedback: 98 })
  const late = () =>
    play(p)(24000)
      .samples.slice(-2400)
      .some((v) => Math.abs(v) > 0.001)
  assert.equal(late(), false)
  const dry = copy(p)
  chain.move(p, f, b.fx, 0)
  assert.equal(late(), true)
  assert.deepEqual(signalChain(b), [f, b.amp])
  assert.equal(b.preAmp, 1)
  assert.equal(changes(dry, p), null)
  assert.deepEqual(media.open(media.pack(p)).patch, p)
  chain.move(p, b.amp, b.fx, 0)
  assert.deepEqual(p, dry)
})

test('Listening to Amp follows its position while a send follows the whole chain', () => {
  const p = build('Tap')
  const b = addPart(p)
  const lane = groups.addReturn(p, 'Tail', [b])
  const feed = groups.feed(b, lane)
  feed.level = 0
  const at = (target = b.amp) => play(p, target)(3072).samples
  const dry = at()
  const filter = insert(p, b, 'sweep', { cut: 210 })
  assert.deepEqual(at(), dry)
  assert.ok(dry.some((v) => v !== 0))
  assert.ok(at(feed).every((v) => v === 0))

  chain.move(p, filter, b.fx, 0)
  assert.notDeepEqual(at(), dry)
  feed.level = 100
  assert.deepEqual(at(feed), at())
})

test('A whole split moves as one stage, including modulation, with source groups first', () => {
  const p = build('Layers')
  const b = addPart(p)
  const [source] = b.sources
  const [a, c, d] = ['sweep', 'transistor', 'drive'].map((k) => insert(p, b, k))
  const link = route(p, 'wheel', c, 'cut', 16)
  const lane = groups.addSources(p, b, [source], 'Top')
  const [inputs] = b.fx
  const stage = chain.split(p, a, 2)
  chain.move(p, b.amp, b.fx, 3)
  assert.deepEqual(signalChain(b), [inputs, stage, b.amp, d])
  assert.equal(b.preAmp, 1)
  assert.equal(chain.parallelAt(p, { owner: b, index: 3 }), undefined)
  assert.equal(chain.parallelAt(p, { owner: b, index: 2 }), stage)
  assert.equal(p.links[0], link)
  const moved = copy(p)
  assert.throws(() => chain.move(p, b.amp, lane.fx))
  assert.throws(() => chain.move(p, b.amp, b.fx, 0))
  assert.throws(() => chain.move(p, b.amp, p.bus))
  assert.throws(() => chain.split(p, stage, 2))
  assert.deepEqual(p, moved)
  chain.flatten(p, stage)
  assert.equal(b.preAmp, 2)
  assert.deepEqual(signalChain(b), [inputs, a, c, b.amp, d])
  chain.move(p, c, lane.fx)
  assert.equal(b.preAmp, 1)
  chain.move(p, c, b.fx, 2)
  assert.equal(b.preAmp, 2)
  assert.equal(remove(p, a), true)
  assert.equal(b.preAmp, 1)
  groups.remove(p, lane)
  assert.deepEqual(signalChain(b), [c, b.amp, d])
  chain.move(p, c, p.bus)
  assert.deepEqual(signalChain(b), [b.amp, d])
  assert.equal(b.preAmp, undefined)
  validate(p)
})

test('Amp can be heard on either side of drive by dragging or browsing the same path', () => {
  const s = new Session(drivenNote().p)
  const [part] = s.group
  const { amp } = part
  const [drive] = part.fx
  const original = copy(s.p)
  const paths = chain.movePaths(s.p, amp)
  assert.deepEqual(paths, [{ owner: part, index: 0 }])
  const move = (index) => moveToGap(s, amp, { owner: part, index })
  for (const i of [0, 1]) {
    assert.equal(move(i).current(), true)
    assert.equal(move(i).commit(), undefined)
  }

  const drop = move(2)
  const trial = drop.hear()
  assert.deepEqual(moveChoice(s, amp, { ...paths[0], index: 1 }).hear().patch, trial.patch)
  assert.deepEqual(s.p, original)
  const strike = (patch) => renderNote(patch, { frames: 2048, keys: [45], velocity: 42 })
  assert.ok(difference(strike(s.p), strike(trial.patch)) > 0.0001)
  assert.equal(drop.commit(), amp)
  assert.deepEqual(signalChain(part), [drive, amp])
  assert.deepEqual(s.p, trial.patch)
  assert.deepEqual(move(0).hear().patch, original)
  s.undo()
  assert.deepEqual(s.p, original)
})

test('A moving envelope separates two filter responses', () => {
  const { patch: p } = library.get('pincer').open()
  const b = p.parts[0]
  const [hp, lp] = b.fx
  chain.move(p, b.amp, b.fx, 2)
  assert.equal(filterPath(p, hp), undefined)
  assert.equal(filterPath(p, lp), undefined)
  chain.move(p, lp, b.fx, 1)
  assert.deepEqual(filterPath(p, hp).stages, [hp, lp])
})

test('Edit, preview and borrow use the same gap, counted from the input', () => {
  const s = new Session(library.get('init').open().patch)
  const b = s.group[0]
  const first = insertChoice(s, b, 'sweep', { index: 0 })
  const preview = first.hear()
  const m = first.commit()
  assert.deepEqual(s.p, preview.patch)
  assert.deepEqual(signalChain(b), [m, b.amp])

  const choice = pasteChoice(s, b, copyInsert(s.p, m), { index: 1, parallel: true })
  const next = choice.hear()
  choice.commit()
  assert.deepEqual(s.p, next.patch)
  assert.equal(b.preAmp, 2)
  const other = build('Borrow')
  paste(other, copyParts(s.p, [b]))
  assert.equal(other.parts[0].preAmp, 2)
  validate(other)
  s.undo()
  assert.deepEqual(s.p, preview.patch)
  s.undo(true)
  assert.deepEqual(s.p, next.patch)
})

test('Reject invalid positions even when a nested branch would have enough processors', () => {
  const p = build('Unordered')
  const b = addPart(p)
  const split = insert(p, b, 'parallel')
  insert(p, split.lanes[0], 'drive')
  for (const n of [2, -1, 0.5, '1', null]) {
    b.preAmp = n
    assert.throws(() => validate(p))
  }
  b.preAmp = 1
  validate(p)
  split.preAmp = 0
  assert.throws(() => validate(p))
})
