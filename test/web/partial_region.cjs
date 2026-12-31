'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const {
  available,
  controlUse,
  requires,
  tracksUsage
} = require('../../src/editor/model/assignment.js')
const { Session } = require('../../src/editor/model/session.js')
const { partials, build, create } = require('../../src/editor/model/create.js')
const { copyRing, pasteRing } = require('../../src/editor/model/resonator.js')
const { addMod, addPart, route, insert } = require('../../src/editor/model/compose.js')
const { bank } = require('../../src/editor/model/bank.js')
const { notes } = require('../../src/editor/model/notes.js')
const { Parameter } = require('../../src/editor/fabric/parameter.js')
const { groups } = require('../../src/editor/model/groups.js')
const { validate } = require('../../src/editor/model/material.js')
const { synth, error } = require('./support/partials.cjs')
const { play, difference } = require('./support/stereo.cjs')

function experiment(n = 32, over = {}) {
  const p = build('Window')
  p.main.level = -24
  const x = partials(n)
  x.group.fill(1)
  const b = addPart(
    p,
    'bank',
    'Body',
    '',
    { partials: x, window: 1, centre: 7, radius: 4, ...over },
    { a: 0.1, d: 1, s: 100, r: 12 }
  )
  return { p, b, m: b.sources[0], x }
}
const rms = (w) => Math.sqrt(w.reduce((s, x) => s + x * x, 0) / w.length)

test('One resonance travels through a shifted, lengthened group and back', () => {
  const shell = create('body', 'n1', 'Shell', { tune: 430, decay: 850, mode: 0, damp: 0 })
  const rows = math.resonances(shell)
  const ring = copyRing(shell.modes, rows, 0)
  const { x, m } = experiment(8, { window: 0, stretch: 30, tune: -12, life: 2 })
  bank.insert(x.points, 0)
  const at = (partials) => math.partials({ ...m, partials }, 69)
  assert.equal(bank.copyRing(x, 1, at(x), 1), undefined)
  const { i, partials: y } = bank.pasteRing(x, 1, at(x), 1, ring)
  assert.equal(i, 1)
  assert.equal(x.rings, undefined)
  assert.equal(y.rings[i], ring.duration / 2)
  assert.deepEqual(y.points[0], x.points[0])
  assert.deepEqual(y.points[1].phases, x.points[1].phases)
  assert.equal(y.points[1].levels[i], ring.level)
  const back = bank.copyRing(y, 1, at(y), i)
  const { modes } = pasteRing(shell.modes, rows, 0, back)
  assert.ok(Math.abs(modes.cents[0]) < 1e-8)
  assert.ok(Math.abs(modes.lengths[0] - 1) < 1e-8)
  bank.setRing(y, i, 0)
  assert.deepEqual(y.rings, undefined)
})

test('A moving band uses the underlying partial and cannot silently shorten a long ring', () => {
  const { x, m } = experiment(8, { centre: 2, tune: -12, life: 2 })
  const region = math.partials(m, 69)
  const ring = { frequency: 880, duration: 420, level: 0.3 }
  const { i, partials: y } = bank.pasteRing(x, 0, region, 7, ring)
  assert.equal(i, 1)
  assert.ok(Math.abs(y.offsets[i]) < 1e-8)
  assert.equal(y.rings[i], ring.duration)
  assert.equal(bank.pasteRing(x, 0, region, 1, { ...ring, duration: 26000 }), undefined)
})

test('tune a partial by note or frequency, keeping the pad, stretch and group shift', () => {
  const { x, m } = experiment(8, { window: 0, pitch: 1, stretch: 30, tune: -12 })
  const i = 1
  x.offsets[i] = -340
  const units = () => bank.tuning(x, i, math.partials(m, 68))
  const field = new Parameter({
    name: 'Tune',
    unit: 'ct',
    min: -1200,
    max: 1200,
    initial: x.offsets[i],
    alternate: units,
    notes
  })
  assert.ok(Math.abs(field.parse('A4') + 30) < 1e-9)
  assert.ok(Math.abs(field.parse('440 Hz') + 30) < 1e-9)
  assert.ok(Math.abs(field.parse('0.44 kHz') + 30) < 1e-9)
  assert.equal(field.parse('19 ct'), 19)
  assert.ok(Number.isNaN(field.parse('0 Hz')))
  assert.ok(Math.abs(units().from(units().to(-25)) + 25) < 1e-9)

  x.group[i] = 0
  assert.ok(Math.abs(field.parse('A5') + 30) < 1e-9)
  x.group[i] = 1
  m.window = 1
  m.centre = 2
  for (const offset of [-640, 0, 419]) {
    x.offsets[i] = offset
    assert.ok(Math.abs(field.parse('A5') + 30) < 1e-9)
  }
})
const db = (a, b) => 20 * Math.log10(a / b)

test('Listening to one partial includes both sides of a group edge', () => {
  const { p, m, x } = experiment(12, { centre: 6, radius: 4, tune: -5, gain: 2 })
  const index = 3
  const isolated = play(p, m, 'partial', index)(4096).samples
  const levels = x.points[0].levels
  const level = levels[index]
  levels.fill(0)
  levels[index] = level
  const single = play(p, m)(4096).samples
  assert.ok(rms(single) > 0)
  assert.ok(error(single, isolated) < 1e-6)
})

test('Fixed bands follow actual frequency. Key tracking follows the same harmonic', () => {
  const { m, x } = experiment(16, { centre: 8, radius: 1, tracking: 0, gain: -48 })
  const peak = (key) => Array.from(math.partials(m, key).weights).findIndex((v) => v > 0.999) + 1
  assert.equal(peak(60), 8)
  assert.equal(peak(72), 4)
  assert.equal(peak(48), 16)
  m.pitch = 12
  assert.equal(peak(60), 4)
  m.tracking = 100
  assert.equal(peak(60), 8)
  assert.equal(peak(72), 8)
  assert.equal(peak(48), 8)
  m.pitch = 0
  x.points[0].levels.fill(0)
  x.points[0].levels[3] = 0.35
  const level = (key) => rms(synth(m, math.hz(key), 6000))
  const a = level(72),
    b = level(60)
  m.tracking = 0
  assert.ok(Math.abs(db(level(72), a) + 48) < 0.01)
  assert.equal(b, level(60))
  x.group[3] = 0
  assert.equal(a, level(72))
})

test('A neutral band can sweep through the bank and rejoin without changing the audio', () => {
  const { p, b, m, x } = experiment(48, { window: 0 })
  x.rings = x.offsets.map((_, i) => 200 + 8 * i)
  const original = play(p)(24000).samples
  m.window = 1
  const movement = addMod(p, 'lfo', 'Play', { rate: 5.1 })
  route(p, movement, m, 'centre', 23)
  groups.addBand(p, b, m)
  const changed = play(p)(24000).samples
  assert.ok(difference(original, changed) < 1e-7)
})

test('A band extracted to another source retains the dry half of each edge', () => {
  const { p, b, m, x } = experiment(24, { centre: 12, radius: 8, life: 1.8, tune: 5 })
  x.rings = x.offsets.map((_, i) => (i % 2 ? 80 : 370))
  bank.mask(x, 'Odd')
  const direct = groups.addSources(p, b, [m], 'Chest')
  const band = groups.addBand(p, b, m, 'Edges')
  insert(p, band, 'drive', { drive: 9 })
  const before = play(p)(12000).samples
  const n = bank.extract(p, b, m)
  assert.equal(m.bandOutput, undefined)
  assert.equal(n.bandOutput, band.id)
  assert.equal(n.output, direct.id)
  const after = play(p)(12000).samples
  assert.ok(error(before, after) < 1e-6)
})

test('Ring times are T60 in milliseconds and only group members follow Length', () => {
  const { p, m, x } = experiment(1, { centre: 1 })
  x.rings = [100]
  const start = 240
  for (const life of [1, 2, 4]) {
    m.life = life
    const ys = synth(m, 1000, 20000)
    const portion = (t) => rms(ys.slice(start + t, start + t + 480))
    assert.ok(Math.abs(db(portion(4800 * life), portion(0)) + 60) < 0.02)
    assert.ok(error(ys, synth(m, 1000, 20000, 37)) < 1e-7)
  }
  x.group[0] = 0
  const plain = synth(m, 1000, 6000)
  m.life = 1
  assert.deepEqual(plain, synth(m, 1000, 6000))
  bank.resize(x, 4)
  assert.deepEqual(x.rings, [100, 0, 0, 0])
  validate(p)
  for (const invalid of [
    [0.5, 0, 0, 0],
    [1, 50],
    [-20, 0, 0, 0],
    [0, 0, 0, 16001]
  ]) {
    x.rings = invalid
    assert.throws(() => validate(p))
  }
})

test('Changing Length advances both ring clocks from the energy already lost', () => {
  const { p, m, x } = experiment(3, { life: 2 })
  x.rings = [350, 410, 1600]
  const advance = play(p)
  const first = advance(4800)
  const before = first.info().decay[m.id]
  assert.ok(Math.abs(before.age - 100) < 1e-7)
  assert.ok(Math.abs(before.selected - 50) < 1e-7)
  first.post({ type: 'panel', changes: [{ id: m.id, key: 'life', value: 0.5 }] })
  const after = advance(4800).info().decay[m.id]
  assert.ok(Math.abs(after.age - 200) < 1e-7)
  assert.ok(Math.abs(after.selected - 250) < 1e-7)
  assert.ok(Math.abs(math.retention(350, 350) - 0.001) < 1e-12)
  assert.equal(math.retention(350, 0), 1)
})

test('The Air plot marks the half-power width at every blend', () => {
  for (const mix of [0, 25, 50, 82, 100]) {
    const peak = math.partialAir(mix, 0)
    assert.ok(Math.abs(peak - Math.sin((mix * Math.PI) / 200) ** 2) < 1e-6)
    for (const edge of [-0.5, 0.5]) {
      assert.ok(Math.abs(math.partialAir(mix, edge) - peak * 0.5) < 1e-6)
    }
  }
})

test('Air follows a moving group across frame changes and irregular host blocks', () => {
  const { p, m, x } = experiment(16, { time: 9, clock: 2, stagger: -89, air: 73, airWidth: 240 })
  bank.insert(x.points, 0)
  x.points[1].phases.fill(0.32)
  bank.insert(x.points, 0, 0.28)
  x.group[5] = 0
  for (const rate of [8000, 44100, 96000]) {
    const run = (n) => synth(m, 220, 4096, n, rate)
    assert.ok(error(run(128), run(7)) < 1e-6)
  }

  const rest = play(p, m, 'rest')(8192)
  const wet = play(p)(8192)
  const lfo = addMod(p, 'lfo', 'Breath', { rate: 9 })
  route(p, lfo, m, 'air', -72)
  route(p, lfo, m, 'airWidth', 12)
  assert.ok(difference(play(p, m, 'rest')(8192).samples, rest.samples) < 1e-7)
  assert.ok(error(wet.samples, play(p)(8192).samples) > 0.01)
})

test('Turning on Air just before the clock wraps fades from the dry tone', () => {
  const { p, m } = experiment(1, { window: 0 })
  const live = play(p)
  const dry = play(p)
  const { post } = live(767)
  dry(767)
  post({ type: 'panel', changes: [{ id: m.id, key: 'air', value: 100 }] })
  const a = live(128).samples
  const b = dry(128).samples
  assert.equal(a[0], b[0])
  assert.ok(Math.abs(a[1] - b[1]) < rms(b) * 0.1)
  assert.ok(error(a, b) > 0.3)
})

test('Stagger spreads the selected times independently of the moving band', () => {
  const { m, x } = experiment(7, { clock: 3, seek: 50, stagger: 100, centre: 4, radius: 4 })
  x.group = [0, 1, 0, 1, 1, 0, 1]
  const times = (t) => math.partials(m, 60, t).times
  assert.ok(times(0.5).every((t) => t === 0.5))
  bank.insert(x.points, 0)
  x.points[0].levels.fill(0)
  x.points[1].levels.fill(1)
  const group = times(0.5)
  assert.deepEqual([...group], [0.5, 0.75, 0.5, 0.55, 0.45, 0.5, 0.25])
  for (const t of [0, 1]) assert.ok(times(t).every((v) => v === t))

  // the split member still contributes its unshifted half at the plain time.
  const { weights } = math.partials(m)
  const single = new Float64Array(2)
  const full = math.spectrum(x.points, group, new Float64Array(14))
  const actual = synth(m, 220, 2048)
  for (const i of group.keys()) {
    math.spectrum(x.points, group, single, i)
    assert.deepEqual(single, full.slice(i * 2, i * 2 + 2))
    assert.deepEqual(single, math.spectrum(x.points, group[i], new Float64Array(2), i))
  }
  x.points[0].levels = Array.from(weights, (w, i) => 0.5 * (1 - w) + group[i] * w)
  x.points.pop()
  assert.ok(error(actual, synth(m, 220, 2048)) < 1e-6)
  bank.insert(x.points, 0)
  bank.mask(x, 'One', 3)
  assert.equal(times(0.5)[3], 0.25)
  m.stagger = -100
  assert.equal(times(0.5)[3], 0.75)
})

test('Stagger preserves loop and bounce across host cuts and phase wraps', () => {
  const { p, m, x } = experiment(12, { time: 11, stagger: 91, tune: -4 })
  bank.insert(x.points, 0)
  x.points[0].phases.fill(0.49)
  x.points[1].phases.fill(-0.49)
  bank.insert(x.points, 0, 0.371)
  x.points[1].levels.fill(0.3)
  for (const clock of [1, 2]) {
    m.clock = clock
    assert.ok(error(synth(m, 220, 4096), synth(m, 220, 4096, 7)) < 1e-6)
  }
  m.stagger = 0
  const still = play(p)(4096).samples
  route(p, addMod(p, 'lfo', 'Spread', { rate: 8 }), m, 'stagger', 90)
  assert.ok(error(still, play(p)(4096).samples) > 0.01)
})

test('Group pan follows the same outer members as Stagger, including holes', () => {
  const { p, m, x } = experiment(7, { firstPan: -100, lastPan: 100, centre: 4, radius: 4 })
  x.group = [0, 1, 0, 1, 1, 0, 1]
  const { pans, weights } = math.partials(m, 48)
  assert.deepEqual([...pans].map(Math.round), [0, -100, 0, -20, 20, 0, 100])
  m.centre = 1
  assert.deepEqual(math.partials(m, 48, 0.5).pans, pans)
  m.centre = 4

  // a partial at the edge has both a centred part and a panned part.
  for (const i of [0, 1, 4, 6]) {
    const { samples, right } = play(p, m, 'partial', i)(2048)
    const pan = 0.01 * pans[i] * weights[i]
    const expected = samples.map((v, j) => pan * (right[j] + v))
    assert.ok(rms(samples) + rms(right) > 0.0001)
    assert.ok(
      difference(
        right.map((v, j) => v - samples[j]),
        expected
      ) < 1e-7
    )
  }

  bank.mask(x, 'One', 4)
  assert.equal(math.partials(m).pans[4], -100)
  m.lastPan = 25
  assert.equal(math.partials(m).pans[4], -100)
})

test('Stereo motion keeps the mono sum and the rest of a moving band unchanged', () => {
  const { p, m, x } = experiment(12, { time: 37, clock: 2, stagger: 80, tune: -3, gain: -3 })
  bank.insert(x.points, 0)
  x.points[1].phases.fill(0.22)
  const lfo = addMod(p, 'lfo', 'Move', { rate: 7 })
  route(p, lfo, m, 'centre', 5)
  const mono = play(p)(8192)
  const rest = play(p, m, 'rest')(8192)
  route(p, lfo, m, 'firstPan', -93)
  route(p, lfo, m, 'lastPan', 85)
  const wide = play(p)(8192)
  const raw = play(p, m)(8192)
  const body = play(p, m, 'rest')(8192)
  const group = play(p, m, 'band')(8192)
  assert.ok(difference(wide.samples, wide.right) > 0.001)
  assert.ok(
    difference(
      wide.samples.map((v, i) => (v + wide.right[i]) / 2),
      mono.samples
    ) < 1e-7
  )
  for (const key of ['samples', 'right']) {
    assert.deepEqual(body[key], rest[key])
    assert.ok(
      difference(
        body[key].map((v, i) => v + group[key][i]),
        raw[key]
      ) < 1e-7
    )
  }
})

test('A last-sample pan or selection change on a held note cannot jump across speakers', () => {
  const { p, m, x } = experiment(1, { window: 0, firstPan: -100 })
  for (const [key, value, target] of [
    ['firstPan', 100, 1],
    ['partials', { ...x, group: [0] }, 0]
  ]) {
    const render = play(p)
    const { post } = render(767)
    post({ type: 'panel', changes: [{ id: m.id, key, value }] })
    const { samples, right } = render(96)
    const pan = samples.map((v, i) => (right[i] - v) / (right[i] + v))
    assert.equal(pan[0], -1)
    assert.equal(pan.at(-1), target)
    assert.ok(difference(pan.subarray(1), pan.subarray(0, -1)) < 0.05)
  }
})

test('A held group moves out of the centre and settles back through a parallel branch', () => {
  const { p, b, m, x } = experiment(8, { window: 0 })
  bank.mask(x, 'Even')
  const path = groups.addBand(p, b, m)
  const fork = insert(p, path, 'parallel')
  insert(p, fork.lanes[0], 'filter', { cut: 1400, q: 62 })
  const reference = play(p)
  const voice = play(p)
  const { post } = voice(1303)
  reference(1303)
  for (const value of [90, -75, 0]) {
    const changes = ['firstPan', 'lastPan'].map((key) => ({ id: m.id, key, value }))
    post({ type: 'panel', changes })
    const { samples, right } = voice(1303)
    const expected = reference(1303).samples
    assert.ok(
      difference(
        samples.map((v, i) => (v + right[i]) / 2),
        expected
      ) < 1e-6
    )
    const width = difference(samples.slice(-128), right.slice(-128))
    assert.ok(value ? width > 0.0001 : width < 1e-7)
  }
})

test('A bank sends stereo to the selected return and keeps its placement through feedback', () => {
  const { p, b, m, x } = experiment(7, { window: 0 })
  bank.mask(x, 'Even')
  const target = groups.addReturn(p, 'Echo')
  const send = groups.send(p, b, target, { from: m.id, outlet: 'band', level: 100 })
  const delay = insert(p, target, 'echo', { time: 8, spread: 0, feedback: 68, mix: 0 })
  insert(p, delay, 'filter', { cut: 2400 })
  for (const [probe, tap] of [[send], [delay, 'wet'], [delay, 'repeats']]) {
    m.firstPan = -100
    m.lastPan = 100
    const a = play(p, probe, tap)(3400)
    m.firstPan = 100
    m.lastPan = -100
    const b = play(p, probe, tap)(3400)
    assert.ok(difference(a.samples, a.right) > 0.0001)
    assert.ok(difference(a.samples, b.right) < 1e-7)
    assert.ok(difference(a.right, b.samples) < 1e-7)
  }
})

test('quiet group controls stay editable and follow the gesture that makes them audible', () => {
  const { p, m } = experiment(4)
  const depth = route(p, 'pressure', m, 'air', 50)
  const s = new Session(p)
  const source = s.byId.get(m.id)
  const idle = (key) => !!controlUse(s, source, key)?.idle
  assert.equal(tracksUsage(source, 'airWidth'), true)
  assert.equal(idle('airWidth'), false)
  s.update(s.byId.get(depth.id), 'on', 0)
  assert.equal(idle('airWidth'), true)
  assert.equal(available(s, source, 'airWidth'), true)
  s.update(source, 'air', 14)
  assert.equal(idle('airWidth'), false)
  assert.equal(idle('life'), true)
  s.reshape(source, (x) => (x.rings = [200, 0, 0, 0]))
  assert.equal(idle('life'), false)
  s.reshape(source, (x) => bank.mask(x, 'Even'))
  assert.equal(idle('life'), true)
  s.reshape(source, (x) => bank.mask(x, 'None'))
  assert.equal(idle('air'), true)
  assert.equal(idle('tune'), true)
  assert.equal(idle('pitch'), false)
})

test('A smaller group parks the unused pan endpoint and preserves its assignment', () => {
  const { p, m } = experiment(6)
  const link = route(p, 'pressure', m, 'lastPan', 70)
  const s = new Session(p)
  const source = s.p.parts[0].sources[0]
  const select = (mode) => s.reshape(source, (x) => bank.mask(x, mode, 2))

  select('None')
  assert.equal(requires(s, source, 'firstPan'), 'Group')
  select('One')
  assert.equal(requires(s, source, 'firstPan'), undefined)
  assert.equal(requires(s, source, 'lastPan'), 'Two in group')
  select('Odd')
  assert.equal(requires(s, source, 'lastPan'), undefined)
  assert.ok(s.p.links.some((r) => r.id === link.id))
})
