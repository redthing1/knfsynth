'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { renderNote, library, math, engine } = require('./setup.cjs')
const { offset, range } = require('../../src/editor/modules/partials/range.js')
const { values } = require('../../src/editor/modules/partials/state.js')
const { bank } = require('../../src/editor/model/bank.js')
const { branch } = require('../../src/editor/model/branch.js')
const { addPart } = require('../../src/editor/model/compose.js')
const { build, partials: patchPartials } = require('../../src/editor/model/create.js')
const { validate } = require('../../src/editor/model/material.js')
const { copy } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
function partialPatch(partials) {
  const p = build('Bank')
  addPart(p, 'bank', 'Tone', '', { partials })
  return p
}
const { play } = require('./support/stereo.cjs')
const { synth, error, render: probe, partialKit } = require('./support/partials.cjs')
const params = (p) => p.parts[0].sources[0]
const render = (p, alt = false) =>
  renderNote(p, { keys: [48], pad: p.pads[0]?.id, alt, frames: 16800 })

test('Scrubbing between partials is continuous and settles on the played phase', () => {
  const p = partialPatch(patchPartials(4))
  const src = params(p)
  const live = play(p, src, 'partial', 0)
  const steady = play(p, src, 'partial', 2)
  const { samples, post } = live(1164)
  steady(1164)
  post({ type: 'listen', id: src.id, band: 'partial', index: 2 })
  const heard = live(253).samples
  const target = steady(253).samples
  assert.ok(Math.abs(samples.at(-1) - target[0]) > 0.01)
  assert.equal(heard[0], samples.at(-1))
  assert.deepEqual(heard.slice(96), target.slice(96))
})

test('Group is independent of the frame. Moving a member out recovers that partial’s pitch', () => {
  const m = params(library.get('tack').open().patch),
    x = m.partials
  assert.equal(x.group.length, 42)
  assert.equal(x.group.filter(Boolean).length, 39)
  x.offsets.fill(0)
  const original = copy(x)
  m.tune = 12
  const pitch = (i) => {
    const { ratios, weights, transpose } = math.partials(m)
    return ratios[i] * (weights[i] ? transpose : 1)
  }
  assert.equal(pitch(16), 34)
  x.group[16] = 0
  assert.equal(pitch(16), 17)
  assert.equal(pitch(17), 36)
  for (const key of [
    'None',
    'All',
    'Odd',
    'Even',
    'One',
    'Invert',
    'Above',
    'Below',
    'Multiples'
  ]) {
    bank.mask(x, key, 16)
    validate(partialPatch(x))
  }
  assert.deepEqual(
    x.group.flatMap((v, i) => (v ? [i + 1] : [])),
    [17, 34]
  )
  assert.deepEqual(x.points, original.points)
})

test('A partial range follows the drag in either direction and names the sounding group', () => {
  const x = patchPartials(82)
  bank.mask(x, 'Range', 81, 9)
  assert.equal(bank.groupName(x), '10–82')
  assert.deepEqual(x.group, [...Array(9).fill(0), ...Array(73).fill(1)])
  bank.mask(x, 'Range', 4, 7)
  assert.equal(bank.groupName(x), '5–8')
  x.group[1] = 1
  assert.equal(bank.groupName(x), '5 of 82')
  for (const name of ['Even', 'Odd', 'All', 'None']) {
    bank.mask(x, name)
    assert.equal(bank.groupName(x), name)
  }
})

test('Resizing pads all frames with silent, unselected partials and bounds saved data', () => {
  const p = partialKit(),
    m = params(p),
    x = m.partials
  const before = render(p)
  bank.resize(x, 128)
  validate(p)
  assert.deepEqual(render(p), before)
  assert.ok(x.points.every((f) => f.levels.length === 128 && f.levels[100] === 0))
  assert.throws(() => bank.resize(x, 129))
  for (const n of [1, 24, 32]) {
    bank.resize(x, n)
    validate(p)
  }
  x.points[3].phases[1] = 0.505
  assert.throws(() => validate(p))
  x.points[3].phases[1] = -0.125
  validate(p)
  x.offsets.pop()
  assert.throws(() => validate(p))
})

test('A neutral new frame interpolates complex coefficients even at the phase wrap', () => {
  const x = patchPartials(2)
  Object.assign(x.points[0], { phases: [0.49, 0.25], levels: [0.9, 0.6] })
  bank.insert(x.points, 0)
  x.points[1].phases = [-0.49, -0.25]
  bank.insert(x.points, 0)
  const mid = x.points[1]
  assert.ok(mid.levels[0] > 0.89 && Math.abs(mid.phases[0]) === 0.5)
  assert.ok(mid.levels[1] < 1e-8)
  assert.equal(mid.at, 0.5)
  validate(partialPatch(x))
})

test('Block boundaries do not smear an attack. Adding a frame stays neutral before it is edited', () => {
  for (const b of partialKit().parts) {
    const m = b.sources[0]
    const base = math.hz(m.root)
    const a = synth(m, base, 4100)
    assert.ok(error(a, synth(m, base, 4100, 51)) < 1e-6)
    bank.insert(m.partials.points, 3)
    assert.ok(error(a, synth(m, base, 4100)) < 1e-6)
    m.partials.points[4].levels[4] = 0.93
    assert.ok(error(a, synth(m, base, 4100)) > 0.01)
  }
})

test('Frame time and oscillator pitch are independent, with optional duration tracking', () => {
  const m = params(partialKit()),
    ref = math.hz(m.root)
  const run = (freq) => probe(m, freq, 512).position
  const a = run(ref)
  assert.ok(a > 0.2 && a < 0.4)
  assert.equal(run(ref * 2), a)
  m.tune = 12
  m.cents = 10
  assert.equal(run(ref), a)
  m.follow = 100
  assert.ok(Math.abs(run(ref * 2) - a * 2) < 1e-12)
  m.clock = 3
  m.seek = 37
  assert.equal(run(ref * 3), 0.37)
  for (const clock of [0, 1, 2, 3]) {
    Object.assign(m, { clock, seek: clock === 3 ? 37 : 0, time: 10, follow: 0 })
    const a = synth(m, ref, 2023, 128)
    assert.ok(error(a, synth(m, ref, 2023, 37)) < 1e-6, 'clock ' + clock)
  }
})

test('Group split sums to the original with active modulation and separate stroke drawings', () => {
  for (const patch of [partialKit(), library.get('tack').open().patch]) {
    const s = new Session(patch),
      m = params(s.p),
      b = s.group[0]
    if (s.kit) {
      s.select(s.pad, 'B')
      s.reshape(m, (x) => {
        bank.mask(x, 'Even', 2)
        x.points[1].levels[7] = 0.7
      })
      s.update(m, 'tune', 2.54)
      s.update(m, 'stagger', -60)
      s.select(s.pad)
    }
    s.update(m, 'air', 89)
    s.update(m, 'airWidth', 160)
    const original = copy(s.p)
    const a = render(s.p),
      r = render(s.p, true)
    const group = s.edit('Split', (p) => bank.extract(p, b, m))
    assert.ok(error(a, render(validate(s.p))) < 2e-6)
    assert.ok(error(r, render(s.p, true)) < 2e-6)
    const other = s.edit('Separate', (p) => branch.separate(p, b, group))
    assert.ok(error(a, render(validate(s.p))) < 2e-6)
    other.amp.wait = 32
    assert.ok(error(a, render(s.p)) > 0.05)
    s.undo()
    s.undo()
    assert.deepEqual(s.p, original)
    s.undo(true)
    s.undo(true)
    validate(s.p)
  }
})

test('Splitting during a held note transfers phase and elapsed time, including detuned partials', () => {
  for (const p of [library.get('tack').open().patch, partialKit()]) {
    const m = params(p)
    m.tune = 2.319
    m.stagger = 78
    m.air = 67
    if (p.pads.length) m.time = 280
    const a = engine(48000),
      b = engine(48000)
    const play = (e) => {
      const samples = new Float32Array(1280)
      for (let i = 0; i < samples.length; i += 128)
        e.render(samples.subarray(i, i + 128), new Float32Array(128))
      return samples
    }
    for (const e of [a, b]) {
      e.message({ type: 'program', patch: copy(p), restart: true })
      e.message({ type: 'on', key: 48, pad: p.pads[0]?.id, alt: true, v: 115, id: 'strike' })
      play(e)
    }
    const phases = {}
    bank.extract(p, p.parts[0], m, phases)
    b.message({ type: 'program', patch: copy(p), phases })
    assert.ok(error(play(a), play(b)) < 2e-6)
  }
})

test('A point at a chosen time preserves both the full bank and its individual curves', () => {
  const p = library.get('glaze').open().patch
  const m = p.parts[1].sources[0]
  const { points, group } = m.partials
  const baseline = copy(points)
  const original = synth(m, math.hz(m.root), 16441)
  const before = new Float64Array(2 * group.length)
  const full = new Float64Array(before.length)
  const after = new Float64Array(2)
  const at = 0.689
  const index = points.findLastIndex((point) => point.at < at)
  bank.insert(points, index, at)
  validate(p)
  assert.equal(points[index + 1].at, at)
  for (let pos = 0; pos <= 512; pos++) {
    const t = pos / 512
    math.spectrum(baseline, t, before)
    math.spectrum(points, t, full)
    for (let i = 0; i < group.length; i++) {
      math.spectrum(points, t, after, i)
      assert.equal(after[0], full[i * 2])
      assert.equal(after[1], full[i * 2 + 1])
      // the inserted point goes through the oscillator’s sine table again.
      assert.ok(Math.abs(after[0] - before[i * 2]) < 1e-6)
      assert.ok(Math.abs(after[1] - before[i * 2 + 1]) < 1e-6)
    }
  }
  assert.ok(error(original, synth(m, math.hz(m.root), 16441)) < 1e-6)
})

test('new bank views start on the strongest drawn partial across frames', () => {
  const shape = (...levels) => ({ points: levels.map((levels) => ({ levels })) })
  assert.equal(bank.strongest(shape([0, 0, 0])), 0)
  assert.equal(bank.strongest(shape([0, 0.07, 0.5], [0.1, 0.8, 0.3])), 1)
  assert.equal(bank.strongest(shape([0.01, 0.07, 0.85], [0.85, 0.1, 0])), 0)
})

test('Partial ranges keep decay ratios, held components and phase continuity', () => {
  assert.deepEqual(range({ i: 4, anchor: 5 }), { first: 4, last: 5, name: '5–6' })
  const { Ring, Phase } = values
  assert.deepEqual(
    [6920, 970, Ring.home].map((v) => offset(Ring, v, -1)),
    [3460, 485, Ring.home]
  )
  assert.equal(offset(Ring, Ring.limit, 1), Ring.limit)
  assert.equal(offset(Phase, -175, -10), 175)
  assert.equal(Ring.parse('2s'), 2000)
  assert.equal(Ring.parse('2 s'), 2000)
  assert.equal(Ring.parse('2 ms'), 2)
  assert.equal(Ring.parse('Hold'), Ring.home)
})
