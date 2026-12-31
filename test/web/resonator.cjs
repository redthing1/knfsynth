'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { fields, limits, strikeMaps } = require('../../src/knf/patch/catalog.js')
const { math, engine } = require('./setup.cjs')
const { build, create } = require('../../src/editor/model/create.js')
const { barCentre } = require('../../src/editor/model/bar_position.js')
const { strikeBar, strikeRow } = require('../../src/editor/model/bar_strike.js')
const { addPart, insert, route } = require('../../src/editor/model/compose.js')
const { Session } = require('../../src/editor/model/session.js')
const { available, controlUse } = require('../../src/editor/model/assignment.js')
const { groupName, mask, toggleRange } = require('../../src/editor/model/tone_group.js')
const { copy, lookup } = require('../../src/editor/model/patch.js')
const { notes } = require('../../src/editor/model/notes.js')
const { noteSets } = require('../../src/editor/model/scales.js')
const { Parameter } = require('../../src/editor/fabric/parameter.js')
const {
  barTuning,
  modeUnits,
  copyRing,
  pasteRing,
  alignments,
  resonanceScale,
  contactNodes
} = require('../../src/editor/model/resonator.js')
const { difference } = require('./support/stereo.cjs')

test('each ring follows the key, stretch and damping with independent tuning and decay', () => {
  const m = create('body', 'n1', 'Bowl', { tune: 220, decay: 360, damp: 0, stretch: 12 })
  const base = math.resonances(m)
  m.modes.cents[2] = 700
  m.modes.lengths[2] = 3
  const changed = math.resonances(m)
  const higher = math.resonances(m, 72)
  for (const [i, row] of changed.entries()) {
    assert.equal(higher[i].frequency, row.frequency * 2)
    assert.equal(higher[i].decay, row.decay)
    if (i !== 2) assert.deepEqual(row, base[i])
  }
  assert.ok(Math.abs(changed[2].frequency / base[2].frequency - 2 ** (7 / 12)) < 1e-8)
  assert.equal(changed[2].decay, 1080)
  m.damp = 60
  const damped = math.resonances(m)
  assert.equal(damped[0].decay, 360)
  assert.ok(damped[2].decay < changed[2].decay)
})

test('the contact view finds protected notes in all four surfaces', () => {
  const m = create('body', 'n1', 'Shell', { tune: 255, decay: 1200, damp: 0, press: 90 })
  for (m.mode of [0, 1, 2, 3]) {
    for (let i = 0; i < limits.modes; ++i) {
      const power = math.touchProfile(m.mode, i)
      const nodes = contactNodes(power)
      assert.ok(nodes.length)
      for (const x of nodes) {
        m.spot = x * 100
        const row = math.resonances(m)[i]
        assert.ok(row.duration > 0.999 * row.decay)
      }
      m.spot = (100 * power.indexOf(Math.max(...power))) / (power.length - 1)
      assert.ok(math.resonances(m)[i].duration < 22)
    }
  }
  assert.deepEqual(contactNodes(math.touchProfile(0, 1)), [0, 0.5, 1])
  const [rim] = contactNodes(math.touchProfile(2, 3))
  assert.ok(Math.abs(rim - 0.43565) < 0.0001)
})

test('a point strike and a fingertip find the same nodes on every surface', () => {
  const m = create('body', 'n1', 'Shell', { strikeMap: 1, position: 25 })
  for (m.mode of [0, 1, 2, 3]) {
    const rows = math.resonances(m)
    for (const [i, mode] of rows.entries()) {
      const profile = math.strikeProfile(m, i)
      const power = math.touchProfile(m.mode, i)
      assert.ok(profile.every((x, j) => Math.abs(x * x - power[j]) < 1e-12))
      assert.equal(profile[60], mode.strike)
      assert.equal(mode.level, Math.abs(m.modes.levels[i] * mode.strike))
    }
  }
  m.mode = 2
  m.partner = 1
  m.position = 50
  m.mallet = 70
  const string = math.resonances(m, 60, true)
  assert.ok(string[0].strike > 0.8)
  assert.ok(Math.abs(string[1].strike) < 1e-12)
  assert.ok(string[2].strike < 0 && string[2].strike > -0.2)
  assert.equal(string[2].strike, math.strikeProfile(m, 2, 241, true)[120])
  assert.ok(math.resonances(m)[1].strike > 0.7)
})

test('a rising tune draws a rising line and keeps its pitch scale as bars move', () => {
  const m = create('body', 'n1', 'Bars', { mode: 2, tune: math.hz(60), stretch: 0 })
  const rows = math.resonances(m)
  const view = barTuning(m.modes, rows)
  let previous = 0
  for (const [i, semitones] of [0, 2, 4, 5, 7, 9, 11, 12].entries()) {
    const cents = 100 * (60 + semitones - notes.pitch(rows[i].frequency))
    const y = view.position(cents, i)
    assert.ok(y > previous)
    previous = y
    const at = view.value(y, i)
    assert.ok(Math.abs(at - cents) < 1e-5)
    m.modes.cents[i] = at
  }
  const moved = barTuning(m.modes, math.resonances(m))
  for (const [i, row] of rows.entries()) {
    assert.equal(moved.position(0, i), view.position(0, i))
    for (const h of [0, 1]) {
      const offset = moved.value(h, i)
      assert.ok(Math.abs(offset) <= limits.modeCents)
      const key = notes.pitch(row.frequency) + offset / 100
      assert.ok(Math.abs(key - Math.round(key)) < 1e-7)
    }
  }
  assert.equal(moved.value(0, 0), -limits.modeCents)
  assert.equal(moved.value(1, 0), limits.modeCents)
})

test('a scale starts at the first bar, including fine tuning, on every geometry', () => {
  const m = create('body', 'n1', 'Keys', { mode: 2, tune: 243, stretch: 0 })
  const scale = () => barTuning(m.modes, math.resonances(m))
  const minor = new Map(noteSets()).get('Minor')
  const row = scale().run(minor)
  assert.deepEqual(
    row.keys.map((key) => Math.round(key - row.keys[0])),
    [0, 2, 3, 5, 7, 8, 10, 12]
  )
  for (m.mode of [0, 1, 2, 3]) {
    for (m.stretch of [0, 52, 100]) {
      for (m.modes.cents[0] of [-1200, -35.2, 0, 47, 1200]) {
        const root = notes.pitch(math.resonances(m)[0].frequency)
        for (const [name, set] of noteSets()) {
          const result = scale().run(set)
          const last = limits.modes - 1
          const minimum = Math.floor(last / set.length) * 12 + set[last % set.length]
          const top = notes.pitch(math.resonances(m)[last].frequency) + limits.modeCents / 100
          if (root + minimum > top + 1e-6) {
            assert.equal(result, undefined, name)
            continue
          }
          assert.ok(result, name)
          assert.equal(result.cents[0], m.modes.cents[0])
          assert.ok(result.cents.every((c) => Math.abs(c) <= limits.modeCents))
          const keys = math
            .resonances({ ...m, modes: { ...m.modes, cents: result.cents } })
            .map((row) => notes.pitch(row.frequency))
          for (const [i, key] of keys.entries()) {
            assert.ok(!i || key > keys[i - 1])
            assert.ok(Math.abs(key - result.keys[i]) < 1e-6)
            const step = Math.round(key - root)
            assert.ok(Math.abs(key - root - step) < 1e-6)
            assert.ok(set.includes(step % 12))
          }
        }
      }
    }
  }
})

test('Pattern takes the written pitches of just one instrument and avoids duplicate scales', () => {
  const phrase = [67, 63, 60, 72, 70, 65, 63].map((key) => ({ key }))
  const toms = [
    { pad: 'p', key: 50, pitch: 2 },
    { pad: 'p', key: 50, pitch: -2 },
    { pad: 'q', key: 56, pitch: 0 }
  ]
  const sets = new Map(noteSets([...phrase, ...toms]))
  assert.deepEqual(sets.get('Pattern scale'), [0, 3, 5, 7, 10])
  assert.ok(!sets.has('Minor pentatonic'))
  assert.deepEqual(new Map(noteSets(toms, { id: 'p', name: 'Tom' })).get('Tom scale'), [0, 4])
  assert.deepEqual(noteSets(toms, { id: 'q' }), noteSets())
  const m = create('body', 'n1', 'Keys', { mode: 2 })
  const { run } = barTuning(m.modes, math.resonances(m))
  assert.equal(run([0, 4]), undefined)
})

test('borrowed notes keep their turns, tuning and first bar across the body', () => {
  const m = create('body', 'n1', 'Keys', { mode: 2 })
  m.modes.cents[0] = 21.5
  const initial = copy(m)
  const pitches = [7, 10.25, 10.25, 14, 12, 9]
  for (const mode of [0, 1, 2, 3]) {
    const model = { ...m, mode }
    const rows = math.resonances(model)
    const { phrase } = barTuning(m.modes, rows)
    const tune = phrase(pitches)
    assert.equal(tune.cents[0], 21.5)
    assert.ok(tune.cents.every((c) => Math.abs(c) <= limits.modeCents))
    const changed = math.resonances({ ...model, modes: { ...model.modes, cents: tune.cents } })
    const root = notes.pitch(rows[0].frequency)
    for (const [i, row] of changed.entries()) {
      const interval = notes.pitch(row.frequency) - root
      const octaves = (interval - (pitches[i % pitches.length] - pitches[0])) / 12
      assert.ok(Math.abs(octaves - Math.round(octaves)) < 1e-6)
    }
  }
  assert.deepEqual(m, initial)
})

test('Bars divides one strike across the modes under the mallet, including the edges', () => {
  const shell = create('body', 'n1', 'Bars', {
    strikeMap: Object.keys(strikeMaps).indexOf('bars'),
    partner: 4
  })
  const energy = (position, mallet) =>
    math.resonances({ ...shell, position, mallet }).map((r) => r.strike ** 2)
  for (let i = 0; i < limits.modes; i++) {
    const position = (100 * (i + 0.5)) / limits.modes
    const row = energy(position, 0)
    assert.equal(row[i], 1)
    assert.equal(row.filter(Boolean).length, 1)
  }
  for (const width of [0, 0.5, 30, 70, 100]) {
    for (const pos of [0, 8, 11.85, 12.5, 50, 72, 100]) {
      assert.ok(Math.abs(energy(pos, width).reduce((a, b) => a + b) - 1) < 1e-12)
    }
  }
  const profile = math.strikeProfile(shell, 3, 241, true)
  assert.equal(profile[60], 0)
  assert.equal(profile[105], 1)
  assert.equal(profile[120] ** 2, energy(50, 0)[4])
  assert.ok(energy(50, 100).every((v) => Math.abs(v - 1 / limits.modes) < 1e-12))
})

test('the strike, the hand on A and the felt on B have independent effects', () => {
  const m = create('body', 'n1', 'Skins', {
    mode: 2,
    partner: 1,
    spot: 0,
    press: 70,
    damp: 0,
    decay: 1250
  })
  const a = math.resonances(m)
  const b = math.resonances(m, 60, true)
  assert.deepEqual(
    a.map((r) => Math.round(r.duration)),
    [41, 1250, 1250, 41, 1250, 1250, 1250, 1250]
  )
  m.breadth = 35
  const wide = math.resonances(m)
  assert.ok(wide[1].duration < a[1].duration)
  assert.ok(wide[0].duration > a[0].duration)
  assert.deepEqual(math.resonances(m, 60, true), b)
  m.felt = 88
  assert.deepEqual(math.resonances(m), wide)
  assert.ok(math.resonances(m, 60, true).every((r) => r.duration < 22))
  m.position = 92
  const changed = math.resonances(m)
  assert.notEqual(changed[0].level, a[0].level)
  assert.deepEqual(
    changed.map((r) => r.duration),
    wide.map((r) => r.duration)
  )
})

test('a second geometry can line up with the third partial of the first', () => {
  const m = create('body', 'n1', 'Plate', { mode: 0, tune: 220, partner: 2, ringB: 1730 })
  m.interval = 12 * Math.log2(3 / 1.44)
  for (const key of [36, 60, 79]) {
    const top = math.resonances(m, key)
    const other = math.resonances(m, key, true)
    assert.ok(Math.abs(top[2].frequency - other[1].frequency) < 1e-8)
    assert.equal(other[0].decay, 1730)
  }
})

test('matching any two modes solves for the interval and survives transposition', () => {
  const m = create('body', 'n1', 'Shell', { mode: 2, partner: 2, interval: -3.14 })
  m.modes.cents[1] = 23
  const a = math.resonances(m)
  const b = math.resonances(m, 60, true)
  const scale = resonanceScale(a, b)
  for (const r of [...a, ...b]) {
    const x = scale.at(r.frequency, a[0].frequency)
    assert.ok(x > 0 && x < 1)
    assert.equal(scale.at(2 * r.frequency, 2 * a[0].frequency), x)
  }
  const matches = alignments(a, b[0], m.interval)
  assert.equal(matches[0].i, 0)
  m.interval = matches.find((t) => t.i === 1).interval
  const aligned = math.resonances(m, 72, true)[0].frequency
  assert.ok(Math.abs(aligned - 2 * a[1].frequency) < 1e-8)
  assert.equal(alignments([{ frequency: 10000 }], { frequency: 23 }, 0).length, 0)
})

test('absolute entry keeps the pitch and decay heard when the editor opened', () => {
  const m = create('body', 'n1', 'Plate', { tune: 220, decay: 500, damp: 0 })
  m.modes.cents[1] = 700
  m.modes.lengths[1] = 0.5
  let note = 72
  const units = (axis) => modeUnits(axis, m.modes, 1, math.resonances(m, note)[1])
  const pitch = new Parameter({
    name: 'Tune',
    notes,
    min: -1200,
    max: 1200,
    unit: 'ct',
    alternate: () => units('Tune')
  })
  const ring = new Parameter({ name: 'Ring', max: 400, unit: '%', alternate: () => units('Ring') })
  const atEntry = pitch.alternate()
  const duration = ring.alternate()
  note = 60
  m.decay = 350
  assert.ok(Math.abs(pitch.parse('440 Hz', atEntry) + 1200) < 1e-9)
  assert.ok(Math.abs(pitch.parse('440 Hz')) < 1e-9)
  assert.ok(Math.abs(pitch.parse('A4', atEntry) + 1200) < 1e-9)
  assert.ok(Math.abs(pitch.parse('A4 +7ct') - 7) < 1e-9)
  assert.equal(pitch.parse('50 ct'), 50)
  assert.equal(ring.parse('125 ms', duration), 25)
  assert.equal(ring.parse('350ms'), 100)
  assert.equal(ring.parse('52.5 %'), 52.5)
  assert.equal(pitch.secondary(0, atEntry), '880 Hz')
  assert.equal(ring.secondary(100), '350 ms')
})

test('Millisecond entry under a finger and pasting a ring use the same audible tail', () => {
  const m = create('body', 'n1', 'Drum', { tune: 170, mode: 2, spot: 0, press: 42 })
  const rows = math.resonances(m)
  const original = rows[0]
  assert.ok(original.duration < original.decay)
  const units = modeUnits('Ring', m.modes, 0, original)
  assert.ok(Math.abs(units.to(100) - original.duration) < 1e-8)
  assert.ok(Math.abs(units.from(original.duration) - 100) < 1e-8)
  assert.ok(Number.isNaN(units.from(100000)))
  const ring = copyRing(m.modes, rows, 0)
  const target = create('body', 'n2', 'Glass', { tune: 228, mode: 1, decay: 370, press: 13 })
  const before = math.resonances(target)
  const plan = pasteRing(target.modes, before, 0, ring)
  assert.equal(plan.i, 0)
  const after = math.resonances({ ...target, modes: plan.modes })
  assert.ok(Math.abs(after[0].frequency - ring.frequency) < 1e-8)
  assert.ok(Math.abs(after[0].duration - ring.duration) < 1e-8)
  assert.deepEqual(after.slice(1), before.slice(1))
  assert.deepEqual(math.resonances(target), before)
})

test('A ring uses the chosen bar when possible and finds a reachable alternative without clipping', () => {
  const m = create('body', 'n1', 'Wire', { tune: 200, mode: 0, stretch: 0, damp: 0 })
  const rows = math.resonances(m)
  const ring = { frequency: 340, duration: 470, level: 0.35 }
  const place = (i) => pasteRing(m.modes, rows, i, ring)
  assert.equal(place(0).i, 0)
  const plan = place(7)
  assert.equal(plan.i, 1)
  assert.equal(plan.modes.levels[1], ring.level)
  const tone = math.resonances({ ...m, modes: plan.modes })[1]
  assert.ok(Math.abs(tone.frequency - 340) < 1e-8)
  assert.ok(Math.abs(tone.duration - 470) < 1e-8)
  ring.duration = 1
  assert.equal(place(1), undefined)
  ring.duration = 470
  ring.frequency = 50
  assert.equal(place(0), undefined)
})

function hammer(p, node, index, band = typeof index === 'string' ? index : 'mode') {
  const dsp = engine(48000)
  const listen = (id) => dsp.message({ type: 'listen', id, band, index })
  dsp.message({ type: 'program', patch: p, restart: true })
  if (index != null) listen(node.id)
  dsp.message({ type: 'on', id: 'hit', key: 66, v: 110 })
  const run = () => {
    const left = new Float32Array(4096)
    const right = new Float32Array(left.length)
    dsp.render(left, right)
    return [left, right]
  }
  const probe = run()
  if (index != null) listen('')
  run()
  return { probe, resumed: run() }
}

test('a tuning preview crosses all eight bars on a private clock with no host lane', () => {
  const p = build('Test')
  p.seq.bpm = 112
  const part = addPart(p, 'contact', 'Pick', '', { clock: 1 })
  const body = insert(p, part, 'body', { strikeMap: 2, mallet: 83, mix: 100 })
  route(p, 'wheel', body, 'position', 100)
  const s = new Session(p)
  const before = copy(s.p)
  const m = s.byId.get(body.id)
  const modes = copy(m.modes)
  modes.cents[1] = 138
  const { patch, listenMs } = strikeRow(s, m, modes, p.seq.bpm)
  assert.deepEqual(patch.automation, before.automation)
  assert.deepEqual(lookup(patch, m.id).modes, modes)
  const dsp = engine(48000)
  dsp.message({ type: 'program', patch, restart: true, audition: true })
  dsp.message({ type: 'on', id: 'audition', key: 60, v: 100, whenIdle: true })
  const positions = new Set()
  const heard = new Set()
  for (let i = 0; i < listenMs * 48; i += 128) {
    const left = new Float32Array(128)
    dsp.render(left, new Float32Array(128))
    const at = dsp.info().controls[m.id][fields.body.indexOf('position')]
    positions.add(at)
    if (left.some((x) => Math.abs(x) > 1e-6)) heard.add(at)
  }
  assert.deepEqual(
    [...positions],
    Array.from({ length: limits.modes }, (_, i) => barCentre(i))
  )
  assert.equal(heard.size, limits.modes)
  assert.deepEqual(s.p, before)
})

test('tapping a bar sounds the chosen pitch on a stationary rake without moving the hand', () => {
  const p = build('Tines')
  const part = addPart(p, 'contact', 'Pick', '', { clock: 1 })
  const [hand] = part.sources
  hand.contacts[0].place = 15
  hand.contacts.push({ ...hand.contacts[0], place: 89, at: 40, seed: 3 })
  const body = insert(p, part, 'body', {
    strikeMap: Object.values(strikeMaps).indexOf(strikeMaps.bars),
    position: 15,
    mallet: 60,
    mix: 100
  })
  route(p, 'wheel', body, 'position', 83)
  route(p, 'pressure', body, 'mallet', 28)
  const s = new Session(p)
  const start = copy(s.p)
  const strike = strikeBar(s, s.byId.get(body.id))
  assert.equal(lookup(strike.patch, body.id).mallet, body.mallet)
  assert.equal(lookup(strike.patch, hand.id).contacts[1].level, 0)
  const { patch } = strikeBar(s, s.byId.get(body.id), 6)
  const tap = lookup(patch, hand.id)
  assert.equal(tap.contacts[0].level, 0)
  assert.ok(tap.contacts[1].level)
  assert.equal(tap.contacts[1].at, 0)
  assert.ok(patch.links.every((link) => !link.on))
  assert.ok(hammer(patch, body, 6).probe[0].some((x) => Math.abs(x) > 0.0001))
  assert.ok(hammer(patch, body, 5).probe[0].every((x) => x === 0))
  assert.deepEqual(s.p, start)
})

for (const shared of [false, true]) {
  test(
    'one mode can be heard without disturbing the ' + (shared ? 'shared' : 'part') + ' chain',
    () => {
      const p = build('Spoon')
      const part = addPart(p, 'noise', 'Tap', '', { level: 23 }, { a: 1, s: 55 })
      const branch = insert(p, shared ? null : part, 'parallel').lanes[0]
      const body = insert(p, branch, 'body', { mode: 1, mix: 100 })
      insert(p, branch, 'filter', { cut: 1850 })
      insert(p, null, 'room')
      const solo = copy(p)
      lookup(solo, body.id).modes.levels.fill(0)
      lookup(solo, body.id).modes.levels[2] = body.modes.levels[2]

      const all = hammer(p, body)
      const heard = hammer(p, body, 2)
      const expected = hammer(solo, body, 2)
      const silent = hammer(solo, body, 1)
      for (const [ch, samples] of heard.probe.entries()) {
        assert.ok(samples.some((x) => Math.abs(x) > 0.001))
        assert.ok(difference(samples, all.probe[ch]) > 0.001)
        assert.deepEqual(samples, expected.probe[ch])
        assert.ok(silent.probe[ch].every((x) => x === 0))
        assert.deepEqual(all.resumed[ch], heard.resumed[ch])
      }
    }
  )
}

test('brush Air onto the upper rings without changing the root or silencing the return', () => {
  const p = build('Skin')
  const part = addPart(p, 'noise', 'Tap', '', { level: 25 }, { a: 1, s: 55 })
  const m = insert(p, part, 'body', { tune: 290, airWidth: 88, mix: 100 })
  const root = hammer(p, m, 0)
  const second = hammer(p, m, 1)
  const s = new Session(p)
  const head = s.byId.get(m.id)
  const idle = (key) => !!controlUse(s, head, key)?.idle
  assert.equal(idle('airWidth'), true)
  assert.equal(available(s, head, 'airWidth'), true)
  assert.equal(groupName(head.modes), 'All')
  s.update(head, 'air', 93)
  assert.equal(idle('airWidth'), false)
  s.reshape(head, (x) => {
    const brush = toggleRange(x, 0)
    brush.set(x, 0, brush.value())
  })
  assert.equal(groupName(head.modes), '2–8')
  const pure = hammer(s.p, head, 0)
  const airy = hammer(s.p, head, 1)
  assert.deepEqual(pure.probe, root.probe)
  assert.ok(difference(airy.probe[0], second.probe[0]) > 0.001)
  assert.deepEqual(airy.resumed, pure.resumed)
  s.reshape(head, (x) => mask(x, 'None'))
  assert.equal(idle('air'), true)
  assert.deepEqual(hammer(s.p, head, 1), second)
  s.reshape(head, (x) => mask(x, 'All'))
  assert.equal(head.modes.group, undefined)
  assert.ok(difference(hammer(s.p, head, 0).probe[0], root.probe[0]) > 0.001)
})

test('striking either side of a node launches opposite motion into a single ring', () => {
  const p = build('Bar')
  const part = addPart(p, 'noise', 'Tap', '', { level: 25 }, { a: 1, s: 55 })
  const m = insert(p, part, 'body', { strikeMap: 1, position: 25, mix: 100 })
  const left = hammer(p, m, 1).probe[0]
  m.position = 75
  const right = hammer(p, m, 1).probe[0]
  assert.ok(left.some((x) => Math.abs(x) > 0.001))
  assert.ok(left.every((x, i) => x === -right[i]))
  m.position = 50
  assert.ok(hammer(p, m, 1).probe[0].every((x) => Math.abs(x) < 1e-12))
  m.strikeMap = 0
  assert.ok(hammer(p, m, 1).probe[0].some((x) => Math.abs(x) > 0.0001))
})

test('two body taps and the mode meters follow stored energy independently of pickup', () => {
  const p = build('Tines')
  const part = addPart(p, 'noise', 'Strike', '', { level: 25 }, { a: 1, s: 55 })
  const body = insert(p, part, 'body', {
    coupling: 4,
    tune: 330,
    decay: 1200,
    ringB: 1200,
    mix: 100
  })
  body.modes.levels.fill(0, 1)
  const dry = hammer(p, body)
  const a = hammer(p, body, 'bodyA')
  const b = hammer(p, body, 'bodyB')
  assert.deepEqual(a.probe, dry.probe)
  assert.ok(difference(a.probe[0], b.probe[0]) > 0.001)
  assert.deepEqual(a.resumed, b.resumed)
  assert.deepEqual(hammer(p, body, 0, 'modeB'), b)
  assert.ok(hammer(p, body, 1, 'modeB').probe[0].every((value) => !value))
  body.pickup = 100
  assert.deepEqual(hammer(p, body).probe, b.probe)

  const dsp = engine(48000)
  dsp.message({ type: 'program', patch: p, restart: true })
  dsp.message({ type: 'on', id: 'strike', key: 60, v: 100 })
  dsp.render(new Float32Array(720), new Float32Array(720))
  const info = dsp.info()
  const power = info.ringing[body.id]
  assert.equal(power.length, 2 * limits.modes)
  assert.ok(power[0] > power[limits.modes])
  assert.ok(power[limits.modes] > 0)
  for (let i = 1; i < limits.modes; i++) {
    assert.equal(power[i], 0)
    assert.equal(power[limits.modes + i], 0)
  }
  assert.ok(info.timing[part.id])
  const previous = Array.from(power)
  dsp.render(new Float32Array(2048), new Float32Array(2048))
  assert.notDeepEqual(Array.from(dsp.info().ringing[body.id]), previous)
  assert.deepEqual(Array.from(power), previous)
})
