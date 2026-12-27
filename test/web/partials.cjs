'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const M = require('./setup.cjs')
function partialPatch(partials) {
  const p = M.build('Bank')
  M.addPart(p, 'bank', 'Tone', '', { partials })
  return p
}
const { synth, error, render: probe } = require('./support/partials.cjs')
const params = (p) => p.parts[0].sources[0]
const render = (p, alt = false) =>
  M.renderNote(p, { keys: [48], pad: p.pads[0]?.id, alt, frames: 16800 })

test('Group is independent of the frame. Moving a member out recovers that partial’s pitch', () => {
  const m = params(M.library.get('fortyTwo').open().patch),
    x = m.partials
  assert.equal(x.group.length, 42)
  assert.equal(x.group.filter(Boolean).length, 29)
  const original = M.copy(x)
  m.tune = 12
  assert.equal(M.math.bankPitch(m, 16), 34)
  x.group[16] = 0
  assert.equal(M.math.bankPitch(m, 16), 17)
  assert.equal(M.math.bankPitch(m, 17), 36)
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
    M.bank.mask(x, key, 16)
    M.validate(partialPatch(x))
  }
  assert.deepEqual(
    x.group.flatMap((v, i) => (v ? [i + 1] : [])),
    [17, 34]
  )
  assert.deepEqual(x.points, original.points)
})

test('Resizing pads all frames with silent, unselected partials and bounds saved data', () => {
  const p = M.library.get('taps').open().patch,
    m = params(p),
    x = m.partials
  const before = render(p)
  M.bank.resize(x, 128)
  M.validate(p)
  assert.deepEqual(render(p), before)
  assert.ok(x.points.every((f) => f.levels.length === 128 && f.levels[100] === 0))
  assert.throws(() => M.bank.resize(x, 129))
  for (const n of [1, 24, 32]) {
    M.bank.resize(x, n)
    M.validate(p)
  }
  x.points[3].phases[1] = 0.505
  assert.throws(() => M.validate(p))
  x.points[3].phases[1] = -0.125
  M.validate(p)
  x.offsets.pop()
  assert.throws(() => M.validate(p))
})

test('A neutral new frame interpolates complex coefficients even at the phase wrap', () => {
  const x = M.bank.create(2)
  Object.assign(x.points[0], { phases: [0.49, 0.25], levels: [0.9, 0.6] })
  M.bank.insert(x.points, 0)
  x.points[1].phases = [-0.49, -0.25]
  M.bank.insert(x.points, 0)
  const mid = x.points[1]
  assert.ok(mid.levels[0] > 0.89 && Math.abs(mid.phases[0]) === 0.5)
  assert.ok(mid.levels[1] < 1e-8)
  assert.equal(mid.at, 0.5)
  M.validate(partialPatch(x))
})

test('Block boundaries do not smear an attack. Adding a frame stays neutral before it is edited', () => {
  for (const b of M.library.get('taps').open().patch.parts) {
    const m = b.sources[0]
    const base = M.math.hz(m.root)
    const a = synth(m, base, 4100)
    assert.ok(error(a, synth(m, base, 4100, 51)) < 1e-6)
    M.bank.insert(m.partials.points, 3)
    assert.ok(error(a, synth(m, base, 4100)) < 1e-6)
    m.partials.points[4].levels[4] = 0.93
    assert.ok(error(a, synth(m, base, 4100)) > 0.01)
  }
})

test('Frame time and oscillator pitch are independent, with optional duration tracking', () => {
  const m = params(M.library.get('taps').open().patch),
    ref = M.math.hz(m.root)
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
  for (const patch of [
    M.library.get('taps').open().patch,
    M.library.get('fortyTwo').open().patch
  ]) {
    const s = new M.Session(patch),
      m = params(s.p),
      b = s.group[0]
    if (s.kit) {
      s.select(s.pad, 'B')
      s.reshape(m, (x) => {
        M.bank.mask(x, 'Even', 2)
        x.points[1].levels[7] = 0.7
      })
      s.update(m, 'tune', 2.54)
      s.select(s.pad)
    }
    const original = M.copy(s.p)
    const a = render(s.p),
      r = render(s.p, true)
    const group = s.edit('Split', (p) => M.bank.extract(p, b, m))
    assert.ok(error(a, render(M.validate(s.p))) < 2e-6)
    assert.ok(error(r, render(s.p, true)) < 2e-6)
    const other = s.edit('Separate', (p) => M.branch.separate(p, b, group))
    assert.ok(error(a, render(M.validate(s.p))) < 2e-6)
    other.amp.wait = 32
    assert.ok(error(a, render(s.p)) > 0.05)
    s.undo()
    s.undo()
    assert.deepEqual(s.p, original)
    s.undo(true)
    s.undo(true)
    M.validate(s.p)
  }
})

test('Splitting during a held note transfers phase and elapsed time, including detuned partials', () => {
  for (const p of [M.library.get('fortyTwo').open().patch, M.library.get('taps').open().patch]) {
    const m = params(p)
    m.tune = 2.319
    if (p.pads.length) m.time = 280
    const a = M.engine(48000),
      b = M.engine(48000)
    const play = (e) => {
      const samples = new Float32Array(1280)
      for (let i = 0; i < samples.length; i += 128)
        e.render(samples.subarray(i, i + 128), new Float32Array(128))
      return samples
    }
    for (const e of [a, b]) {
      e.message({ type: 'program', patch: M.copy(p), restart: true })
      e.message({ type: 'on', key: 48, pad: p.pads[0]?.id, alt: true, v: 115, id: 'strike' })
      play(e)
    }
    const phases = {}
    M.bank.extract(p, p.parts[0], m, phases)
    b.message({ type: 'program', patch: M.copy(p), phases })
    assert.ok(error(play(a), play(b)) < 2e-6)
  }
})

test('A point at a chosen time preserves both the full bank and its individual curves', () => {
  const p = M.library.get('glaze').open().patch
  const m = p.parts[1].sources[0]
  const { points, group } = m.partials
  const baseline = M.copy(points)
  const original = synth(m, M.math.hz(m.root), 16441)
  const before = new Float64Array(2 * group.length)
  const full = new Float64Array(before.length)
  const after = new Float64Array(2)
  const at = 0.689
  const index = points.findLastIndex((point) => point.at < at)
  M.bank.insert(points, index, at)
  M.validate(p)
  assert.equal(points[index + 1].at, at)
  for (let pos = 0; pos <= 512; pos++) {
    const t = pos / 512
    M.math.spectrum(baseline, t, before)
    M.math.spectrum(points, t, full)
    for (let i = 0; i < group.length; i++) {
      M.math.spectrum(points, t, after, i)
      assert.equal(after[0], full[i * 2])
      assert.equal(after[1], full[i * 2 + 1])
      // the inserted point goes through the oscillator’s sine table again.
      assert.ok(Math.abs(after[0] - before[i * 2]) < 1e-6)
      assert.ok(Math.abs(after[1] - before[i * 2 + 1]) < 1e-6)
    }
  }
  assert.ok(error(original, synth(m, M.math.hz(m.root), 16441)) < 1e-6)
})

test('new bank views start on the strongest drawn partial across frames', () => {
  const shape = (...levels) => ({ points: levels.map((levels) => ({ levels })) })
  assert.equal(M.bank.strongest(shape([0, 0, 0])), 0)
  assert.equal(M.bank.strongest(shape([0, 0.07, 0.5], [0.1, 0.8, 0.3])), 1)
  assert.equal(M.bank.strongest(shape([0.01, 0.07, 0.85], [0.85, 0.1, 0])), 0)
})
