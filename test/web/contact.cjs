'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math, library } = require('./setup.cjs')
const { contactMask, contactPoint, limits } = require('../../src/knf/patch/catalog.js')
const { addPad, addPart } = require('../../src/editor/model/compose.js')
const { contact } = require('../../src/editor/model/contact.js')
const { strikeTiming, pullTime, warp } = require('../../src/editor/model/strike_timing.js')
const {
  contactTiming,
  copyContacts,
  pasteContacts
} = require('../../src/editor/model/contact_edit.js')
const {
  bounce,
  bounceRoom,
  moveStrike,
  strikes
} = require('../../src/editor/model/contact_bounce.js')
const { capture, shape, dragGroup } = require('../../src/editor/model/contact_group.js')
const { build } = require('../../src/editor/model/create.js')
const { validate } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')
const { host } = require('./support/host.cjs')
const { difference, play } = require('./support/stereo.cjs')

const lastTap = contactPoint.at.max

test('The last tap on the two-second ruler still shows its full tail', () => {
  const tap = {
    ...contact.make([], lastTap),
    rise: contactPoint.rise.max,
    decay: contactPoint.decay.max
  }
  const wave = math.contactWave([tap], { seed: 1 }, contact.end(tap) * 1.08)
  assert.equal(wave.findIndex((x) => x), lastTap * 48 + 1)
  assert.ok(wave.slice((lastTap + tap.rise) * 48).some((x) => x > 0.1))
})

test('Comparing a group at its first strike preserves the gaps and the played drawing', () => {
  const points = [64, 4, 45, 72].map((at) => contact.make([], at))
  const group = contact.atStrike(points, [0, 2, 3])
  assert.deepEqual(
    group.contacts.map((p) => p.at),
    [19, 0, 27]
  )
  assert.deepEqual(group.hitNumbers, [3, 2, 4])
  assert.deepEqual(contact.atStrike(points, [3]).contacts, [{ ...points[3], at: 0 }])
  assert.deepEqual(
    points.map((p) => p.at),
    [64, 4, 45, 72]
  )
})

test('A contact gesture moves on one axis without rounding the other', () => {
  const tap = { ...contact.make(), at: 7.123, level: -25.132 }
  assert.deepEqual(contact.move(tap, 'place', -2, 0), { at: 5.12, level: tap.level })
  assert.deepEqual(contact.move(tap, 'place', 0, -2), { at: tap.at, level: -100 })
  assert.deepEqual(contact.move(tap, 'tail', -9, 0), { decay: 0.08 })
  assert.deepEqual(contact.move(tap, 'rise', 8, 0), { rise: 8.28 })
})

test('Additional bands have independent grains. A duplicate keeps its noise and edits separately', () => {
  const points = [{ ...contact.make([], 2, true), name: 'Mute' }]
  contact.add(points, 0, 'copy', 0)
  contact.add(points, 1, 'band', 3)
  assert.equal(points[1].at, 0)
  assert.equal(points[1].seed, points[0].seed)
  assert.notEqual(points[1].seed, points[2].seed)
  assert.notEqual(points[1].name, points[0].name)
  points[1].hz = 840
  assert.notEqual(points[0].hz, 840)
  while (points.length < limits.contacts) contact.add(points, 0, 'tap')
  assert.throws(() => contact.add(points, 0, 'band'))
})

test('dragging a contact start tracks the pointer as the longest tail changes', () => {
  const hits = [
    { at: 0, tail: 60 },
    { at: 20, tail: 40 },
    { at: 35, tail: 5 }
  ]
  for (const scale of [0.125, 0.94, 1, 1.5, 3, 4]) {
    const end = Math.max(...hits.map((p) => p.at * scale + p.tail))
    for (const { at } of hits.slice(1)) {
      const x = (at * scale) / end
      assert.ok(Math.abs(contact.spacingAt(hits, at, x) - scale) < 1e-10)
    }
  }
  assert.equal(contact.spacingAt(hits, 20, 1), Infinity)
})

test('The pitch curve and envelope show independent clocks under transposition and stretch', () => {
  const p = { ...contact.make(), at: 2, rise: 1, decay: 40, hz: 110, bend: 12, sweep: 6 }
  const v = math.contact({ track: 100, stretch: 2 }, p, 72, 150)
  assert.equal(v.time, 3)
  assert.deepEqual([v.at, v.rise, v.decay, v.sweep], [6, 3, 120, 18])
  const tight = math.contact({ track: 100, stretch: 2, spacing: 0.25 }, p, 72, 150)
  assert.deepEqual(tight, { ...v, at: 1.5, time: 0.75 })
  assert.deepEqual([...v.samples.slice(0, 3)], [0, 1, 440])
  assert.deepEqual([...v.samples.slice(-3)], [1, 0, 220])
  assert.equal(v.samples[(3 * v.steps) / 2 + 2], 275)
})

test('The strike preview sums the two selected outputs, including complete cancellation', () => {
  const p = contact.make([], 2, true)
  const q = { ...p, at: 4, level: -23 }
  const render = (point, outlet = 0, seed = 4) => math.contactWave([p, point], { seed }, 30, outlet)
  const first = render(q, 1)
  const second = render(q, 2)
  assert.ok(first.some((x) => x !== 0))
  assert.ok(first.slice(0, 96).every((x) => x === 0))
  assert.equal(
    difference(
      render(q),
      first.map((x, i) => x + second[i])
    ),
    0
  )
  assert.ok(difference(first, render(q, 1, 5)) > 0.01)
  assert.ok(render({ ...p, level: -p.level }).every((x) => x === 0))
})

test('texture moves the noise continuously through the original grain and leaves taps alone', () => {
  const points = [contact.make(), contact.make([], 0, true)]
  const strike = (texture, mask) => math.contactWave(points, { texture }, 32, mask)
  assert.deepEqual(strike(-27, 1), strike(34, 1))

  const original = strike(0, 2)
  assert.ok(difference(original, strike(10, 2)) > 0.01)
  for (const boundary of [-25, 0, 25]) {
    assert.ok(difference(strike(boundary - 0.001, 2), strike(boundary + 0.001, 2)) < 0.0001)
  }
})

test('two hands alternate on a pad with the same pitch, timing and velocity', () => {
  const p = build('Clap', 'Drum')
  const pad = addPad(p, 'Hands', 48)
  const strike = addPart(p, 'contact', 'Band', pad.id).sources[0]
  strike.contacts = [contact.make([], 0, true), contact.make([], 4)]
  const s = new Session(p)
  s.addModulation('variation', strike.id, 'texture')
  const audio = host(validate(s.p))

  function hit() {
    audio.on(48, 'note', 95, { pad: pad.id })
    const samples = audio.run(44)
    audio.off('note')
    audio.run(100)
    return samples
  }
  const first = hit()
  assert.ok(difference(first, hit()) > 0.01)
  assert.deepEqual(first, hit())
})

test('The document reader rejects malformed contact drawings', () => {
  const p = build('Strike')
  const m = addPart(p, 'contact', 'Skin').sources[0]
  const tap = contact.make()
  m.contacts = Array.from({ length: limits.contacts }, () => ({ ...tap }))
  validate(p)
  for (const invalid of [
    [],
    [...m.contacts, tap],
    [{ ...tap, level: -101 }],
    [{ ...tap, seed: 1.42 }],
    [{ ...tap, rise: 0 }],
    [{ ...tap, at: -1 }],
    [{ ...tap, name: 1 }]
  ]) {
    m.contacts = invalid
    assert.throws(() => validate(p))
  }
})

test('Range edits keep the original anchor and a sparse selection never loses its last row', () => {
  const pick = (view, i, mode) => contact.select(view, 6, i, mode)
  const start = pick({}, 3)
  const range = pick(start, 1, 'range')
  assert.deepEqual(range.indices, [1, 2, 3])
  assert.deepEqual(pick(range, 4, 'range').indices, [3, 4])
  const sparse = pick(range, 2, 'toggle')
  assert.deepEqual(sparse.indices, [1, 3])
  assert.deepEqual(pick(start, 3, 'toggle').indices, [3])
  assert.deepEqual(pick(sparse, 1, 'all').indices, [0, 1, 2, 3, 4, 5])
})

test('A group moves and scales from one snapshot, preserving signed gains and band ratios', () => {
  const points = [
    { ...contact.make(), name: 'Tip', at: 3, rise: 1, decay: 8, hz: 200, level: -40 },
    contact.make([], 2, true),
    { ...contact.make([], 9, true), name: 'Air', rise: 2, decay: 20, hz: 4000, level: 20 }
  ]
  const fixed = { ...points[1] }
  const base = capture(points, [0, 2])
  shape(points, base, { at: lastTap, level: 0 })
  assert.deepEqual(
    points.map((p) => p.at),
    [lastTap - 6, 2, lastTap]
  )
  shape(points, base, { at: 4, level: 80, hz: base.hz / 2 })
  assert.deepEqual(
    points.map((p) => p.level),
    [-80, fixed.level, 40]
  )
  assert.deepEqual(
    points.map((p) => p.at),
    [4, 2, 10]
  )
  assert.deepEqual(
    points.map((p) => p.hz),
    [100, fixed.hz, 2000]
  )
  assert.equal(points[2].width, 800)
  assert.deepEqual(points[1], fixed)
  shape(points, base, dragGroup(base, 2, 'tail', -base.span / 2, 0))
  assert.deepEqual(
    points.map((p) => p.at),
    [3, 2, 6]
  )
  assert.equal(points[0].rise, 0.5)
  assert.equal(points[2].decay, 10)
  assert.equal(points[2].sweep, 2)
  assert.equal(points[2].hz, 2000)
  contact.add(points, 2, 'copy', 10, [0, 2])
  assert.deepEqual(
    points.slice(3).map((p) => p.name),
    ['Tip 2', 'Air 2']
  )
  assert.equal(points[4].at - points[3].at, 3)
  assert.equal(points[4].seed, points[2].seed)
})

test('The selected contacts sound identical to the same drawing without the other rows', () => {
  const patch = build('Hits')
  const m = addPart(patch, 'contact').sources[0]
  const points = Array.from({ length: limits.contacts }, (_, i) => ({
    ...contact.make([], i / 3, i % 2),
    seed: i + 1,
    level: i % 3 ? 12 : -8
  }))
  m.contacts = points
  const indices = [0, 3, limits.contacts - 1]
  const preview = math.contactWave(points, { seed: 17 }, 40, contactMask(indices))
  const sound = play(patch, m, 'contact', indices)(2048).samples
  m.contacts = indices.map((i) => points[i])
  assert.ok(sound.some((sample) => sample !== 0))
  assert.equal(difference(sound, play(patch, m)(2048).samples), 0)
  assert.equal(difference(preview, math.contactWave(m.contacts, { seed: 17 }, 40)), 0)
})

test('One group drag on an alternate stroke undoes as one local edit', () => {
  const { patch } = library.get('palm').open()
  const s = new Session(patch)
  s.select(s.pad, 'B')
  const m = s.group[0].sources.find((x) => x.kind === 'contact')
  const before = structuredClone(s.p)
  const origin = capture(s.val(m, 'contacts'), [0, 2])
  s.begin('Shape contacts')
  for (const level of [20, 45, 38]) s.reshape(m, (points) => shape(points, origin, { level }))
  s.finish()
  const after = structuredClone(s.p)
  assert.deepEqual(m.contacts, before.parts[0].sources.find((x) => x.id === m.id).contacts)
  assert.notDeepEqual(after.local, before.local)
  s.undo()
  assert.deepEqual(s.p, before)
  s.undo(true)
  assert.deepEqual(s.p, after)
})

test('Bending the spacing preserves hand-placed accents and keeps each hit in order', () => {
  const settings = { hits: 4, span: 60, tighten: 0, end: 12.5 }
  const even = strikes(settings)
  assert.deepEqual(
    even.map((h) => h.at),
    [0, 20, 40, 60]
  )
  const fall = strikes({ ...settings, tighten: 75 })
  const rise = strikes({ ...settings, tighten: -75 })
  assert.ok(fall[1].at > 20 && rise[1].at < 20)
  assert.ok(fall[2].level < fall[1].level && fall[2].level > fall[3].level)

  settings.tighten = 75
  const accents = moveStrike(fall, 1, 24, 0.78, settings.tighten)
  const edited = strikes(settings, accents)
  assert.ok(Math.abs(edited[1].at - 24) < 1e-10)
  assert.equal(edited[1].level, 0.78)
  assert.deepEqual(edited[2], fall[2])
  const doubled = strikes({ ...settings, hits: 7, span: 120 }, accents)
  assert.equal(doubled[2].at, edited[1].at * 2)
  assert.equal(doubled[2].level, edited[1].level)
  const edge = moveStrike(edited, 1, 500, -4, settings.tighten)
  const result = strikes(settings, edge)
  assert.ok(result[1].at < result[2].at && result[1].level > 0)
})

test('A grace note preserves a sparse strike and stops at the last complete copy', () => {
  const p = build('Hits')
  const points = Array.from({ length: limits.contacts - 3 }, (_, i) => contact.make([], i))
  points[0] = { ...points[0], at: lastTap - 32, name: 'Skin', level: -48 }
  points[2] = { ...contact.make([], lastTap - 26, true), name: 'Air', level: 32 }
  const source = addPart(p, 'contact').sources[0]
  source.contacts = points
  const s = new Session(p)
  const m = s.byId.get(source.id)
  const pick = [0, 2]
  assert.deepEqual(bounceRoom(points, pick), { hits: 2, span: 26, available: true })
  const settings = { hits: 2, span: 26, tighten: 60, end: 100 }
  const soft = moveStrike(strikes(settings), 0, 10, 0.25, settings.tighten)
  const plan = bounce(s, m, pick, strikes(settings, soft))
  assert.deepEqual(plan.selection, [0, 2, 3, 4])
  assert.deepEqual(plan.drawing[3], { ...points[0], at: lastTap - 6, name: 'Skin 2' })
  assert.deepEqual(plan.drawing[4], { ...points[2], at: lastTap, name: 'Air 2' })
  assert.equal(plan.drawing[0].level, -12)
  assert.equal(plan.drawing[2].level, 8)
  assert.deepEqual(plan.drawing[1], points[1])
  assert.deepEqual(plan.drawing.slice(5), points.slice(3))
  assert.equal(bounceRoom(plan.drawing, [4]).available, false)
  assert.equal(bounceRoom(plan.drawing, pick).available, false)
  for (const overflow of [{ hits: 3 }, { span: 27 }])
    assert.throws(() => bounce(s, m, pick, strikes({ ...settings, ...overflow })))
  assert.deepEqual(s.p, p)
  plan.commit()
  validate(s.p)
})

test('A roll bends around its outer strikes and swings pairs in time order', () => {
  const rows = [410, 110, 210, 110, 10, 310].map((at, i) => ({ at, level: i === 3 ? -0.7 : 0.3 }))
  assert.equal(strikeTiming(rows.slice(0, 2)), undefined)
  const row = strikeTiming(rows)
  assert.equal(row.points[1].level, 0.7)
  assert.equal(row.move({}).size, 0)
  assert.deepEqual(
    [...row.move({ swing: 33 })],
    [
      [110, 143],
      [310, 343]
    ]
  )
  const later = row.move({ tighten: 40 })
  assert.ok(Math.abs(later.get(210) - (10 + (400 * 2) / 3)) < 1e-10)
  for (const tighten of [-100, -45, 0, 53, 100]) {
    for (const swing of [-48, 0, 48]) {
      const map = row.move({ tighten, swing })
      const times = row.points.map(({ at }) => map.get(at) ?? at)
      assert.equal(times[0], 10)
      assert.equal(times.at(-1), 410)
      assert.ok(times.slice(1).every((t, i) => t > times[i]))
      assert.ok(Math.abs(pullTime(0.25, warp(0.25, tighten)) - tighten) < 1e-10)
    }
  }
})

test('A local stroke can bend its roll without moving a neighbour or unstacking a hit', () => {
  const s = new Session(library.get('palm').open().patch)
  s.select(s.pad, 'B')
  const m = s.group[0].sources.find((x) => x.kind === 'contact')
  const hit = m.contacts[0]
  delete s.p.local[s.local][m.id + '.contacts']
  m.contacts = [230, 72, 72, 12, 72, 98].map((at, i) => ({ ...hit, at, level: 0.1 * i }))
  const expected = structuredClone(m.contacts)
  m.spacing = 3
  const pick = [0, 1, 2, 3]
  const row = contactTiming(s, m, pick)
  const edit = row.edit(row.move({ even: true }))
  const heard = edit.hear()
  expected[1].at = expected[2].at = 121
  assert.deepEqual(edit.drawing, expected)
  assert.deepEqual(heard.patch.local[s.local][m.id + '.contacts'], expected)
  assert.equal(heard.listenMs,1190)
  assert.equal(s.val(m, 'contacts')[1].at, 72)
  edit.commit()
  assert.deepEqual(s.p, heard.patch)
  s.undo()
  assert.equal(s.val(s.byId.get(m.id), 'contacts')[1].at, 72)
})

test('Rake bends the spacing of its ridges without touching the timed drawing', () => {
  const s = new Session(library.get('palm').open().patch)
  const m = s.group[0].sources.find((x) => x.kind === 'contact')
  m.clock = 1
  m.contacts = [17, 55, 30].map((at) => ({ ...m.contacts[0], at, place: 0 }))
  const row = contactTiming(s, m, [2])
  const plan = row.edit(row.move({ tighten: 30 }))
  const { drawing } = plan
  assert.deepEqual(drawing.map((p) => p.at), [17, 55, 30])
  assert.equal(drawing[0].place, 0)
  assert.equal(drawing[1].place, 0)
  assert.ok(drawing[2].place > row.points[1].at && drawing[2].place < row.points[2].at)
})

test('A bounce audition leaves no edits. Accept writes one stroke and one undo step', () => {
  const { patch } = library.get('palm').open()
  for (const scope of ['', 'A', 'B']) {
    const s = new Session(patch)
    s.select(s.pad, scope)
    const m = s.group[0].sources.find((x) => x.kind === 'contact')
    const before = structuredClone(s.p)
    const hits = strikes({ hits: 3, span: 78, tighten: 35, end: 30 })
    const plan = bounce(s, m, [0, 2], hits)
    const trial = plan.hear()
    assert.equal(trial.scope, scope)
    assert.equal(trial.pad.id, s.pad)
    s.monitor = m.id
    s.band = 'contact'
    const isolated = plan.hear()
    assert.equal(isolated.monitor, m.id)
    const drawing =
      isolated.patch.local[s.local]?.[m.id + '.contacts'] ??
      isolated.parts[0].sources.find((x) => x.id === m.id).contacts
    assert.deepEqual(drawing, plan.drawing)
    assert.equal(isolated.band, 'contact')
    assert.deepEqual(isolated.index, plan.selection)
    const heard = math.contactWave(drawing, m, 130, contactMask(isolated.index))
    const picked = math.contactWave(copyContacts(plan.drawing, plan.selection), m, 130)
    assert.ok(heard.some((v) => v !== 0))
    assert.equal(difference(heard, picked), 0)
    assert.deepEqual(s.p, before)
    assert.equal(s.state.past.length, 0)
    plan.commit()
    const after = structuredClone(s.p)
    assert.deepEqual(after, trial.patch)
    assert.equal(s.state.past.length, 1)
    if (scope) {
      assert.deepEqual(after.parts, before.parts)
      assert.notEqual(s.val(m, 'contacts')[1], m.contacts[1])
    } else assert.deepEqual(after.local, before.local)
    s.undo()
    assert.deepEqual(s.p, before)
    s.undo(true)
    assert.deepEqual(s.p, after)
  }
})

test('A sparse bounce can travel between pads without changing the other stroke', () => {
  const { patch } = library.get('palm').open()
  const s = new Session(patch)
  s.select(s.pad, 'B')
  const donor = s.group[0].sources[0]
  const hits = strikes({ hits: 2, span: 16.5, tighten: 0, end: 65 })
  const flam = bounce(s, donor, [0, 2], hits)
  flam.commit()
  const rows = copyContacts(s.val(donor, 'contacts'), flam.selection)
  assert.ok(rows.some((p) => p.level < 0))
  s.reshape(donor, (points) => (points[0].level = 0))
  assert.ok(rows[0].level > 0)

  s.select(s.p.pads[1].id, 'A')
  const m = s.group[0].sources[0]
  const before = structuredClone(s.p)
  const incoming = pasteContacts(s, m, rows)
  const trial = incoming.hear()
  assert.deepEqual(s.p, before)
  incoming.commit()
  const edited = s.val(m, 'contacts')
  assert.deepEqual(s.p, trial.patch)
  assert.deepEqual(edited.slice(0, m.contacts.length), m.contacts)
  assert.deepEqual(s.p, {
    ...before,
    local: { ...before.local, [s.local]: { [m.id + '.contacts']: edited } }
  })
  for (const [i, row] of rows.entries()) {
    const item = edited[incoming.selection[i]]
    assert.deepEqual(item, { ...row, name: item.name })
    assert.notEqual(item, row)
  }
  assert.equal(new Set(edited.map((p) => p.name)).size, edited.length)
  s.undo()
  assert.deepEqual(s.p, before)
  s.undo(true)
  assert.deepEqual(s.p, trial.patch)
})

test('A pointed paste fits a whole gesture at the edge or leaves the target alone', () => {
  const p = build('Edge')
  const source = addPart(p, 'contact').sources[0]
  source.contacts = Array.from({ length: limits.contacts - 2 }, (_, i) => contact.make([], i))
  const s = new Session(p)
  const m = s.byId.get(source.id)
  const rows = [contact.make([], 22, true), contact.make([], 9)]
  const plan = pasteContacts(s, m, rows, lastTap - 1)
  assert.equal(plan.start, lastTap - 13)
  assert.deepEqual(
    plan.drawing.slice(-2).map((p) => p.at),
    [lastTap, lastTap - 13]
  )
  assert.throws(() => pasteContacts(s, m, [...rows, contact.make()]))
  assert.equal(s.state.past.length, 0)
  assert.deepEqual(s.p, p)
  plan.commit()
  validate(s.p)
  assert.equal(m.contacts.length, limits.contacts)
  assert.throws(() => pasteContacts(s, m, rows))
  assert.equal(s.state.past.length, 1)
  s.undo()
  assert.deepEqual(s.p, p)
})
