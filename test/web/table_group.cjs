'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, renderNote } = require('./setup.cjs')
const { groupPath, followScan } = require('../../src/knf/patch/catalog.js')
const { play, difference } = require('./support/stereo.cjs')
const { addPad, addPart, addSource, insert, replace } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { exchangePlan } = require('../../src/editor/model/exchange.js')
const { groups } = require('../../src/editor/model/groups.js')
const { isolate } = require('../../src/editor/model/harmonics.js')
const { addWire } = require('../../src/editor/model/oscillators.js')
const { validate } = require('../../src/editor/model/material.js')
const { listenSettings } = require('../../src/editor/model/choices.js')
const { copyScan } = require('../../src/editor/model/scans.js')
const { Session } = require('../../src/editor/model/session.js')
const { scaledTime, timeChoices } = require('../../src/editor/model/timing.js')
const { copy } = require('../../src/editor/model/patch.js')

function sweep() {
  const p = library.get('swivel').open().patch
  const b = p.parts[0]
  const m = b.sources[0]
  Object.assign(m, {
    unison: 12,
    restart: 1,
    wander: 3,
    scatter: 85,
    spreadX: 27,
    spreadY: 38,
    width: 37,
    warp: 62,
    odd: -43,
    sync: 0,
    time: 50,
    reverse: 1
  })
  m.cycles.blend = 'spectral'
  return { p, b, m }
}

test('a moving group follows every member and the loop return through the same phase', () => {
  const { p, b, m } = sweep()
  const frames = 6167
  const plain = play(p)(frames)
  const reference = copy(p)
  const target = reference.parts[0].sources[0]
  for (const row of target.cycles.rows)
    for (const f of row.frames)
      f.samples = isolate(f.samples, 6, 9, false).rows[0].frames[0].samples

  const lane = groups.addBand(p, b, m, 'Edge')
  m.cycles.group = [6, 9]
  const joined = play(p)(frames)
  const group = play(p, m, 'band')(frames)
  const isolated = play(reference, target)(frames)
  insert(p, lane, 'filter', { cut: 470, q: 42 })
  const wet = play(p)(frames)
  assert.ok(difference(group.samples, group.right) > 1e-4)
  for (const side of ['samples', 'right']) {
    assert.ok(difference(joined[side], plain[side]) < 1e-7)
    assert.ok(difference(group[side], isolated[side]) < 1e-6)
    assert.ok(difference(wet[side], plain[side]) > 1e-5)
  }

  // The moving group keeps feeding the filter while the listener is locked to one cycle.
  const live = play(p)
  const { post } = live(1133)
  post({ type: 'listen', id: m.id, band: 'frame', index: 15 })
  live(512)
  const cycle = isolate(m.cycles.rows[0].frames[0].samples, 2, 5, false)
  post({ type: 'listen', id: m.id, cycle })
  live(2048)
  post({ type: 'listen', id: '' })
  live(1024)
  const elapsed = 1133 + 512 + 2048 + 1024
  const back = live(frames - elapsed)
  for (const side of ['samples', 'right']) assert.deepEqual(back[side], wet[side].subarray(elapsed))
})

test('the selected harmonics can travel independently without a second oscillator', () => {
  for (const blend of ['step', 'linear', 'spectral', 'aligned']) {
    const { p, m } = sweep()
    p.links = []
    m.cycles.blend = blend
    m.cycles.group = [3, 8]
    m.unison = 5
    const frames = 5867
    const plain = play(p)(frames)
    for (const [main, key] of Object.entries(groupPath)) m[key] = m[main]
    const matched = play(p)(frames)
    Object.assign(m, {
      groupClock: 2,
      groupTime: 67,
      groupSeek: 93,
      groupEnd: 10,
      groupRow: 74,
      groupEndRow: 19,
      groupSpreadX: 8,
      groupSpreadY: 9,
      groupReverse: 0
    })
    const moving = play(p)(frames)
    const selected = play(p, m, 'band')(frames)
    const rest = play(p, m, 'rest')(frames)
    const source = play(p, m)(frames)

    // compare the moved harmonics against the same gesture on the whole table.
    for (const [main, key] of Object.entries(groupPath)) m[main] = m[key]
    m.groupClock = followScan
    const reference = play(p, m, 'band')(frames)
    for (const side of ['samples', 'right']) {
      const joined = selected[side].map((x, i) => x + rest[side][i])
      assert.ok(difference(joined, source[side]) < 1e-7)
      assert.equal(difference(matched[side], plain[side]), 0)
      assert.ok(difference(moving[side], plain[side]) > 0.005)
      assert.ok(difference(selected[side], reference[side]) < 1e-7)
    }
  }
})

test('a latched listen crosses between both scans without exposing the rest of the mix', () => {
  const { p, m } = sweep()
  m.cycles.group = [3, 8]
  Object.assign(m, { groupClock: 2, groupTime: 141, groupSeek: 88, groupEnd: 10 })
  const start = 1153
  const steps = [
    ['rest', 61],
    ['band', 39],
    ['rest', 352]
  ]
  const frames = start + steps.reduce((n, [, count]) => n + count, 0)
  const band = play(p, m, 'band')(frames)
  const rest = play(p, m, 'rest')(frames)
  const live = play(p, m, 'band')
  const { post } = live(start)
  let at = start
  let blend = 1
  for (const [side, count] of steps) {
    post({ type: 'listen', id: m.id, band: side })
    const heard = live(count)
    for (let i = 0; i < count; ++i) {
      for (const channel of ['samples', 'right']) {
        const expected = blend * band[channel][at] + (1 - blend) * rest[channel][at]
        assert.ok(Math.abs(heard[channel][i] - expected) < 1e-6)
      }
      // four milliseconds, including a change of mind in the middle of the fade.
      blend = Math.max(0, Math.min(1, blend + (side === 'band' ? 1 : -1) / 192))
      at++
    }
  }
})

test('copying a scan shares the gestures, with independent depths and beat timing', () => {
  const { other } = library.get('swivel').open()
  const s = new Session(other)
  const m = s.p.parts[0].sources[0]
  const original = play(s.p)(9984)
  const moves = s.p.links.filter((l) => l.to === m.id && Object.hasOwn(groupPath, l.key))
  assert.ok(moves.length)
  const copy = copyScan(s, m)
  assert.equal(copy.assignments, moves.length)
  copy.apply()
  const shared = play(s.p)(9984)
  for (const side of ['samples', 'right']) assert.equal(difference(original[side], shared[side]), 0)

  const source = moves[0]
  const link = s.p.links.find(
    (l) => l.to === m.id && l.key === groupPath[source.key] && l.from === source.from
  )
  assert.notEqual(link.id, source.id)
  assert.equal(link.amount, source.amount)
  const amount = source.amount
  s.update(link, 'amount', 0)
  assert.equal(source.amount, amount)
  assert.equal(copyScan(s, m).assignments, 0)

  const time = m.time
  const timing = timeChoices(s, m, 90, groupPath)
  const eighth = timing.choices.findIndex((c) => c.name === '1/8')
  timing.apply(eighth)
  assert.equal(m.time, time)
  assert.equal(m.groupSync, 1)
  assert.ok(Math.abs(m.groupTime * scaledTime(s, m, 'groupTime', 90) - 60000 / 180) < 1e-6)
  s.undo()
  const after = s.byId.get(m.id)
  assert.equal(after.groupTime, time)
  assert.equal(after.groupClock, after.clock)
})

test('changing a beat in headphones keeps the same harmonics until the choice is made', () => {
  const s = new Session(library.get('rill').open().patch)
  const source = s.group[0].sources[0]
  const before = copy(s.p)
  s.setMonitor(source.id, 'band')
  const menu = timeChoices(s, source, 91, groupPath)
  const eighth = menu.choices.findIndex((c) => c.name === '1/8T')
  const trial = listenSettings(s, source, menu.settings(eighth))
  assert.equal(trial.monitor, source.id)
  assert.equal(trial.band, 'band')
  assert.deepEqual(s.p, before)
  assert.notEqual(trial.patch.parts[0].sources[0].groupTime, source.groupTime)

  menu.apply(eighth)
  assert.deepEqual(s.p, trial.patch)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('the group reports its own playhead when the rest stays still', () => {
  const { p, m } = sweep()
  p.links = []
  Object.assign(m, {
    clock: 3,
    groupClock: 1,
    groupTime: 100,
    groupSeek: 10,
    groupEnd: 60,
    groupRow: 70,
    groupEndRow: 20,
    groupFade: 20
  })
  m.cycles.group = [3, 7]

  const live = play(p)
  const { post, info } = live(1920)
  const half = info().scan[m.id]
  assert.equal(half.seek, undefined)
  assert.ok(Math.abs(half.groupSeek - 35) < 0.001)
  assert.ok(Math.abs(half.groupRow - 45) < 0.001)
  live(2368)
  assert.ok(info().scan[m.id].groupHome > 0.3)
  post({ type: 'panel', changes: [{ id: m.id, key: 'groupClock', value: followScan }] })
  live(256)
  assert.equal(info().scan[m.id], undefined)
})

test('detaching a group during a loop return and rejoining it preserve the held chord', () => {
  const { p, m } = sweep()
  p.links = []
  m.cycles.group = [4, 10]
  m.fade = 35
  const live = play(p)
  const dry = play(p)
  const { post } = live(2017)
  dry(2017)
  const change = (values) => {
    const changes = Object.entries(values).map(([key, value]) => ({ id: m.id, key, value }))
    post({ type: 'panel', changes })
  }
  const check = (n, matched) => {
    const a = live(n)
    const b = dry(n)
    for (const side of ['samples', 'right']) {
      const error = difference(a[side], b[side])
      assert.ok(matched ? error < 1e-7 : error > 0.001)
    }
  }

  change(Object.fromEntries(Object.entries(groupPath).map(([main, key]) => [key, m[main]])))
  for (const n of [8, 91, 373, 841]) check(n, true)
  change({ groupTime: 170, groupRow: 92 })
  check(3161, false)
  change({ groupClock: followScan })
  live(137)
  dry(137)
  check(2873, true)
})

test('assigning and moving the group under a held key preserves its phase and scan', () => {
  const { p, b, m } = sweep()
  const live = play(p)
  const dry = play(p)
  const { post } = live(1649)
  dry(1649)
  const check = (n) => {
    const x = live(n)
    const y = dry(n)
    for (const side of ['samples', 'right']) assert.ok(difference(x[side], y[side]) < 1e-7)
  }

  m.cycles.group = [6, 9]
  groups.addBand(p, b, m, 'Group')
  post({ type: 'program', patch: p })
  check(313)
  for (const group of [[3, 19], undefined]) {
    m.cycles.group = group
    post({ type: 'panel', changes: [{ id: m.id, key: 'cycles', value: m.cycles }] })
    check(877)
  }
})

test('the complete oscillator keeps driving linked tuning, FM, sync and ring modulation', () => {
  const { p, b, m } = sweep()
  const carrier = addSource(p, b, 'osc', { follows: m.id, ratio: 1.5 })
  const wire = addWire(p, b, m, carrier, { depth: 73 })
  Object.assign(m, { unison: 4, pitch: 7 })
  const lane = groups.addBand(p, b, m, 'Muted')
  lane.on = 0
  for (const link of [0, 1, 2, 3]) {
    wire.link = link
    delete m.cycles.group
    const plain = play(p, carrier)(8013)
    m.cycles.group = [1, 9]
    const split = play(p, carrier)(8013)
    assert.deepEqual(split.samples, plain.samples)
    assert.ok(split.samples.some((v) => v))
  }
})

test('a stroke with no group sends everything to the main path, even after an engine swap', () => {
  const p = build('Local', 'Drum')
  const pad = addPad(p, 'Rim', 43)
  const b = addPart(p, 'table', 'Wood', pad.id, { seek: 68 })
  const m = b.sources[0]
  const hit = (alt) => renderNote(p, { pad: pad.id, alt, keys: [43], frames: 4128 })
  const whole = hit(true)
  const lane = groups.addBand(p, b, m, 'Muted')
  lane.on = 0
  p.local[pad.id + 'B'] = { [m.id + '.cycles']: copy(m.cycles) }
  m.cycles.group = [1, 127]
  m.groupClock = 2
  assert.equal(exchangePlan(p, b, m, 'osc').band, true)
  assert.equal(exchangePlan(p, b, m, 'table').band, false)
  replace(p, m, 'osc')
  validate(p)
  assert.deepEqual(groups.bandMembers(b, lane), [])
  assert.deepEqual(groups.savedBands(b, lane), [{ node: m, saved: m.variants.table }])
  replace(p, m, 'table')
  assert.deepEqual(groups.savedBands(b, lane), [])
  validate(p)
  assert.equal(m.bandOutput, lane.id)
  assert.deepEqual(m.cycles.group, [1, 127])
  assert.ok(whole.some((v) => v))
  assert.deepEqual(hit(true), whole)
  assert.ok(hit(false).every((v) => v === 0))
})

test('Wire plays the same moving chord dry, leaving only its chosen harmonics to ring', () => {
  const { patch, other } = library.get('swivel').open()
  const dry = play(patch)()
  const wire = play(other)()

  other.mods.find((m) => m.name === 'Wire').value = 0
  const returned = play(other)()
  for (const channel of ['samples', 'right']) {
    assert.ok(difference(dry[channel], wire[channel]) > 0.01)
    assert.ok(difference(dry[channel], returned[channel]) < 1e-6)
  }
})
