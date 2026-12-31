'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { build } = require('../../src/editor/model/create.js')
const {
  addPad,
  insert,
  addPart,
  addMod,
  remove,
  replace,
  route
} = require('../../src/editor/model/compose.js')
const { scalingChoice, connectionChoice } = require('../../src/editor/model/choices.js')
const { chooseHits, hitPartner, hitRule } = require('../../src/editor/model/hit_pattern.js')
const { ranges } = require('../../src/editor/model/ranges.js')
const { write } = require('../../src/editor/model/patch.js')
const {
  hitChoice,
  hitSources,
  hitResponse,
  hitStrength
} = require('../../src/editor/model/hit_choices.js')
const { available, sourceRange } = require('../../src/editor/model/assignment.js')
const { exchangePlan } = require('../../src/editor/model/exchange.js')
const { copyMovement, pasteMovement, separate } = require('../../src/editor/model/movements.js')
const { copyParts, paste } = require('../../src/editor/model/transfer.js')
const { Session } = require('../../src/editor/model/session.js')
const { contact } = require('../../src/editor/model/contact.js')
const { hitClocks } = require('../../src/knf/patch/catalog.js')
const { validate } = require('../../src/editor/model/material.js')
const { play } = require('./support/stereo.cjs')
const { math } = require('./setup.cjs')

function instrument(times) {
  const p = build('Ridges')
  const [tone] = addPart(p, 'osc', 'Tone').sources
  const contacts = times.map((at) => ({ ...contact.make(), at, level: 1 }))
  const [hand] = addPart(p, 'contact', 'Hand', '', { contacts, level: 0 }).sources
  const snap = addMod(p, 'contour', 'Snap', {
    triggerFrom: hand.id,
    mode: hitClocks.contour.value,
    time: 100
  })
  snap.line.held = [
    { at: 0, level: 1 },
    { at: 1, level: 0 }
  ]
  snap.line.loop = 0
  const held = addMod(p, 'hold', 'Catch', {
    triggerFrom: hand.id,
    clock: hitClocks.hold.value
  })
  route(p, 'wheel', held, 'level')
  route(p, snap, tone, 'pitch', 12)
  route(p, held, tone, 'level', -33)
  return { p, tone, hand, snap, held }
}

test('A silent drawing starts a curve and catches a value on independent turns', () => {
  const { p, hand, snap, held } = instrument([8.5, 0.4, 5.6, 3])
  snap.every = held.every = 2
  held.first = 2
  const run = play(p)
  const { post, info } = run(64)
  assert.equal(info().x[snap.id], 0)
  post({ type: 'wheel', value: 0.55 })
  const first = run(64).info()
  assert.equal(first.cursor[snap.id], 0)
  assert.equal(first.x[held.id], 0)
  const second = run(128).info()
  assert.ok(second.cursor[snap.id] > 0)
  assert.ok(Math.abs(second.x[held.id] - 0.55) < 1e-5)
  post({ type: 'wheel', value: 1 })
  const third = run(128).info()
  assert.equal(third.cursor[snap.id], 0)
  assert.equal(third.x[held.id], second.x[held.id])
  assert.equal(run(128).info().x[held.id], 1)
  const silent = play(p)(512).info()
  hand.level = 100
  assert.deepEqual(play(p)(512).info().cursor[snap.id], silent.cursor[snap.id])
  hand.on = 0
  assert.equal(play(p)(512).info().cursor[snap.id], undefined)
})

test('Hear passes only the selected attacks into the sound and keeps their original turn', () => {
  const { p, hand, snap, held } = instrument([8, 0, 4, 12])
  hand.contacts.forEach((row, i) => (row.level = [87, 92, -48, 31][i]))
  snap.every = held.every = 2
  held.first = 2
  held.input = 1
  const hear = play(p, hand, 'strike', [2])
  const tap = hear(320).info()
  assert.equal(tap.x[snap.id], 0)
  assert.ok(Math.abs(tap.x[held.id] - 0.48) < 1e-5)
  const after = hear(448).info()
  assert.equal(after.x[snap.id], 0)
  assert.equal(after.x[held.id], tap.x[held.id])

  const normal = play(p)(768).info()
  const dry = play(p, hand, 'contact', [2])(768).info()
  assert.deepEqual(dry.x, normal.x)
  assert.ok(normal.x[snap.id] > 0)
  assert.ok(Math.abs(normal.x[held.id] - 0.31) < 1e-5)

  // Lifting the button midway through a roll restores the later hits.
  const part = play(p, hand, 'strike', [2])
  part(320).post({ type: 'listen' })
  assert.deepEqual(part(448).info().x, normal.x)
})

test('The selected taps reach the normal output with the rest of the sound intact', () => {
  const p = build('Double')
  addPart(p)
  const contacts = [0, 2, 5].map((at) => contact.make([], at))
  const [hand] = addPart(p, 'contact', 'Drum', '', { contacts }).sources
  const selected = play(p, hand, 'strike', [0, 2])(2048)
  assert.notDeepEqual(selected.samples, play(p)(2048).samples)
  hand.contacts[1].level = 0
  assert.deepEqual(selected.samples, play(p)(2048).samples)
})

test('follow one contact into an individual line without muting the other pickups', () => {
  const p = build('Bell')
  const contacts = [0, 4, 9].map((at) => contact.make([], at))
  const part = addPart(p, 'contact', 'Mallet', '', { contacts })
  const hand = part.sources[0]
  const mesh = insert(p, part, 'mesh', { mix: 100, coupling: 79 })
  const strike = { id: hand.id, index: 1 }
  const heard = (input) => play(p, mesh, 'line B', 0, input)(2400).samples

  const second = heard(strike)
  assert.ok(second.some((x) => Math.abs(x) > 0.001))
  assert.notDeepEqual(second, heard())
  assert.notDeepEqual(second, play(p, mesh, 'line A', 0, strike)(2400).samples)

  hand.contacts[0].level = hand.contacts[2].level = 0
  assert.deepEqual(second, heard())
})

test('Strength catches the strongest accepted strike, even from a silent or inverted row', () => {
  const { p, hand, held } = instrument([0, 0.25, 4])
  held.input = 1
  hand.contacts.forEach((row, i) => (row.level = [21, -82, 36][i]))
  const run = play(p)
  const { info, post } = run(64)
  assert.equal(info().x[held.id], 0)
  post({ type: 'wheel', value: 1 })
  const first = run(64).info()
  assert.ok(Math.abs(first.x[held.id] - 0.82) < 1e-5)
  assert.equal(first.levels[held.id].input, first.x[held.id])
  const split = play(p)
  split(8)
  assert.equal(split(120).info().x[held.id], first.x[held.id])
  assert.ok(Math.abs(run(192).info().x[held.id] - 0.36) < 1e-5)
  hand.level = 100
  held.every = 2
  assert.ok(Math.abs(play(p)(128).info().x[held.id] - 0.21) < 1e-5)
})

test('Strength follows the same scattered accents that launch grains', () => {
  const { p, hand, held } = instrument([0])
  replace(p, hand, 'dust')
  Object.assign(hand, { rate: 20, scatter: 86, seed: 33, level: 0 })
  Object.assign(held, { input: 1, first: 2, every: 2 })
  const { impacts } = math.dustImpacts(hand, 0, 4)
  const [wait, strength] = [impacts[1], impacts[2]]
  const run = play(p)
  const frames = Math.floor((48000 * wait) / hand.rate)
  assert.equal(run(frames).info().x[held.id], 0)
  assert.ok(Math.abs(run(128).info().x[held.id] - strength) < 1e-5)
})

test('New hit-driven Sample & Hold starts on Strength and keeps a separate Input', () => {
  const s = new Session(instrument([0]).p)
  const [hand] = s.p.parts[1].sources
  const held = hitChoice(s, hand, 'hold').commit()
  assert.ok(available(s, held, 'input'))
  assert.ok(!available(s, held, 'level'))
  assert.deepEqual(sourceRange(s, held), [0, 1])
  assert.ok(Math.abs(play(s.p)(128).info().x[held.id] - 0.01) < 1e-5)
  held.level = 27
  held.input = 0
  assert.ok(available(s, held, 'level'))
  assert.ok(Math.abs(play(s.p)(128).info().x[held.id] - 0.27) < 1e-5)
  held.input = 1
  held.clock = 0
  assert.ok(!available(s, held, 'input') && available(s, held, 'level'))
  assert.ok(Math.abs(play(s.p)(128).info().x[held.id] - 0.27) < 1e-5)
})

test('A late impact on an earlier key cannot start the new key’s drawing', () => {
  const { p, snap } = instrument([6])
  const run = play(p)
  run(192).post({ type: 'on', key: 57, id: 'second', v: 85 })
  const older = run(192).info()
  assert.equal(older.levels[snap.id].output, 1)
  assert.equal(older.x[snap.id], 0)
  assert.equal(older.cursor[snap.id], undefined)
  assert.equal(run(192).info().cursor[snap.id], 0)
})

test('Impact clocks keep their time across adjoining hits and split buffers', () => {
  const { p, snap } = instrument([0, 1.8, 3, 4.4, 30])
  const run = play(p)
  run(64)
  for (let i = 0; i < 4; i++) assert.equal(run(64).info().cursor[snap.id], 0)
  const whole = play(p)(4096).samples
  const split = play(p)
  for (let i = 0; i < whole.length; i += 53) {
    const block = whole.subarray(i, i + 53)
    assert.deepEqual(split(block.length).samples, block)
  }
})

test('A single Rake clocks independent movements on each pass', () => {
  const { p, hand, snap, held } = instrument([0])
  hand.contacts[0].place = 35
  hand.clock = 1
  snap.direction = 1
  held.direction = 2
  route(p, 'wheel', hand, 'seek', 100)
  const run = play(p)
  const { post } = run(128)
  const move = (value) => {
    post({ type: 'wheel', value })
    const { levels } = run(512).info()
    return [levels[snap.id].output, levels[held.id].output]
  }
  assert.deepEqual(move(1), [1, 0])
  assert.deepEqual(move(1), [0, 0])
  assert.deepEqual(move(0), [0, 1])
  assert.deepEqual(move(1), [1, 0])
})

test('Exchanging a driver parks its clocks and a silent Dust stream can take over', () => {
  const { p, hand, snap } = instrument([0])
  replace(p, hand, 'osc')
  assert.equal(play(p)(512).info().x[snap.id], 0)
  replace(p, hand, 'dust')
  Object.assign(hand, { rate: 100, scatter: 0, level: 0 })
  const run = play(p)
  assert.equal(run(128).info().cursor[snap.id], 0)
  assert.ok(run(384).info().cursor[snap.id] > 0)
  assert.equal(run(64).info().cursor[snap.id], 0)
})

test('A hit clock requires a real impact source and can wait disconnected', () => {
  const { p, snap, tone, hand } = instrument([1])
  for (const id of [tone.id, p.parts[1].id, snap.id, 'missing']) {
    snap.triggerFrom = id
    assert.throws(() => validate(p))
  }
  delete snap.triggerFrom
  assert.equal(play(p)(384).info().x[snap.id], 0)
  tone.triggerFrom = hand.id
  assert.throws(() => validate(p))
})

test('Starting at the dial hears a silent hand across parts, on this pad and stroke only', () => {
  const p = build('Paper', 'Drum')
  const rim = addPad(p, 'Rim', 48)
  const kick = addPad(p, 'Kick', 36)
  const shell = addPart(p, 'osc', 'Shell', rim.id)
  const stick = addPart(p, 'contact', 'Stick', rim.id, { level: 0 })
  const foot = addPart(p, 'dust', 'Foot', kick.id)
  shell.velHigh = 99
  write(p, stick, 'velLow', 87, rim.id + 'B')
  const s = new Session(p)
  s.select(rim.id, 'B')
  const before = structuredClone(s.p)
  const to = shell.sources[0].id
  const make = (kind, hand) => hitResponse(s, hand, kind, to, 'pitch', 7)
  assert.throws(() => make('contour', s.byId.get(foot.sources[0].id)))
  for (const kind of Object.keys(hitClocks)) {
    const hands = hitSources(s, to)
    assert.deepEqual(
      hands.map((m) => m.id),
      [stick.sources[0].id]
    )
    const trial = make(kind, hands[0])
    const heard = trial.hear()
    assert.equal(heard.player.id, stick.id)
    assert.deepEqual(ranges.nearest(heard, 48, 62, true), { key: 48, v: 87 })
    assert.deepEqual(ranges.nearest(heard, 48, 112, false), { key: 48, v: 99 })
    assert.equal(heard.scope, 'B')
    assert.deepEqual(s.p, before)
    const link = trial.commit()
    assert.deepEqual(heard.patch, s.p)
    const source = s.byId.get(link.from)
    assert.equal(source.triggerFrom, hands[0].id)
    assert.equal(source[hitClocks[kind].key], hitClocks[kind].value)
    if (kind === 'hold') assert.equal(source.input, 1)
    else if (kind === 'contour') assert.equal(source.line.held.at(-1).level, 0)
    else assert.ok(source.offset1 && source.offset1 !== source.offset2)
    assert.equal(s.val(link, 'on'), 1)
    s.select(rim.id, 'A')
    assert.equal(s.val(link, 'on'), 0)
    s.undo()
    assert.deepEqual(s.p, before)
    s.select(rim.id, 'B')
  }
})

test('Preview a connected player and receiver where both sound on a split keyboard', () => {
  const { p, snap, tone } = instrument([0])
  const [speaker, hand] = p.parts
  Object.assign(speaker, { keyHigh: 60, velLow: 42 })
  Object.assign(hand, { keyLow: 58, velHigh: 69 })
  addPart(p, 'noise', 'Unrelated')
  const s = new Session(p)
  const trial = connectionChoice(s, snap.id, tone.id, 'pitch').hear()
  assert.deepEqual(ranges.nearest(trial, 48, 94), { key: 58, v: 69 })
  assert.deepEqual(ranges.nearest(trial, 68, 24), { key: 60, v: 42 })
  trial.player.keyLow = 63
  assert.deepEqual(ranges.nearest(trial, 68, 24), { key: 60, v: 42 })
})

test('Use just the strikes that launch the contour for depth and reuse a matching reader', () => {
  const { p, hand, snap } = instrument([0, 5, 10, 15])
  snap.first = snap.every = 2
  hand.contacts.forEach((t, i) => (t.level = [92, -37, 80, 69][i]))
  const s = new Session(p)
  const link = s.p.links.find((l) => l.from === snap.id)
  const factor = hitStrength(s, link)
  const trial = scalingChoice(s, link, factor.create)
  const heard = trial.hear()
  assert.equal(s.p.mods.length, 2)
  const result = trial.commit()
  assert.deepEqual(heard.patch, s.p)
  const force = s.byId.get(result.via)
  assert.equal(force.triggerFrom, hand.id)
  assert.equal(hitStrength(s, result).existing, force)
  const run = play(s.p)
  const read = (n) => run(n).info().x[force.id]
  assert.equal(read(170), 0)
  assert.ok(Math.abs(read(370) - 0.37) < 1e-5)
  assert.ok(Math.abs(read(355) - 0.69) < 1e-5)
  s.undo()
  assert.deepEqual(s.p, p)
})

test('Paint a contour and its strength together, then edit either independently', () => {
  const { p, snap } = instrument([0, 60, 110, 230, 380])
  const s = new Session(p)
  const edge = s.byId.get(snap.id)
  const link = s.p.links.find((m) => m.from === edge.id)
  assert.equal(hitPartner(s, edge), undefined)
  const { via } = scalingChoice(s, link, hitStrength(s, link).create).commit()
  const force = s.byId.get(via)
  const pair = hitPartner(s, edge)
  assert.deepEqual(pair, { player: force, split: false })
  assert.equal(hitPartner(s, force).player, edge)
  const before = structuredClone(s.p)
  const picked = { first: 1, every: 5, hitMask: 0b01011 }
  const trial = chooseHits(s, edge, picked, pair)
  const heard = trial.hear()
  assert.deepEqual(s.p, before)
  trial.commit()
  assert.deepEqual(s.p, heard.patch)
  assert.deepEqual(hitRule(s, force), picked)
  assert.deepEqual(hitRule(s, edge), picked)
  chooseHits(s, force, { ...picked, hitMask: 0b01001 }).commit()
  assert.deepEqual(hitRule(s, edge), picked)
  assert.equal(s.val(force, 'hitMask'), 0b01001)
  s.undo()
  s.undo()
  assert.deepEqual(s.p, before)
})

test('A hand-picked rhythm gates both the contour and its strength, including tap sixteen', () => {
  const { p, hand, snap } = instrument(Array.from({ length: 16 }, (_, i) => 5 * i))
  Object.assign(snap, { first: 1, every: 16, hitMask: 0x8032 })
  hand.contacts.forEach((tap, i) => (tap.level = 5 * (i + 1)))
  const s = new Session(p)
  const link = s.p.links.find((l) => l.from === snap.id)
  const { via } = scalingChoice(s, link, hitStrength(s, link).create).commit()
  const run = play(s.p)
  let value = 0
  for (let n = 1; n <= 16; ++n) {
    const info = run(240).info()
    if ([2, 5, 6, 16].includes(n)) value = n * 0.05
    assert.ok(Math.abs(info.x[via] - value) < 1e-5)
    if (n === 1) assert.equal(info.x[snap.id], 0)
  }
})

test('Choosing either end of a hit connection previews one reversible edit', () => {
  const s = new Session(instrument([0, 100]).p)
  const { p } = s
  const [snap, held] = p.mods
  const [hand] = p.parts[1].sources
  const make = hitChoice(s, hand, 'contour')
  const preview = make.hear()
  assert.equal(preview.parts.length, 2)
  const added = make.commit()
  assert.deepEqual(s.p, preview.patch)
  assert.equal(added.triggerFrom, hand.id)
  assert.equal(added.mode, hitClocks.contour.value)
  assert.equal(added.line.held.at(-1).level, 0)
  assert.ok(available(s, added, 'every'))
  for (const key of ['seek', 'threshold', 'gap', 'direction', 'r'])
    assert.ok(!available(s, added, key))
  assert.ok(available(s, held, 'first') && !available(s, held, 'trigger'))
  assert.deepEqual(
    exchangePlan(p, p.parts[1], hand, 'osc').hits.map((l) => l.to),
    [snap, held, added]
  )
  hitChoice(s, null, held).commit()
  const dust = hitChoice(s, 'dust', held, p.parts[0])
  const listen = dust.hear().patch
  dust.commit()
  assert.deepEqual(s.p, listen)
  const next = s.byId.get(held.triggerFrom)
  assert.equal(next.kind, 'dust')
  assert.equal(next.level, 0)
  assert.ok(p.parts[0].sources.includes(next))
  s.undo()
  assert.equal(s.byId.get(held.id).triggerFrom, undefined)
  assert.ok(!s.byId.has(next.id))
  s.undo()
  assert.equal(s.byId.get(held.id).triggerFrom, hand.id)
})

test('Copied clocks follow their own hand and never borrow an unrelated source by id', () => {
  const { p, snap, hand } = instrument([4])
  const data = copyMovement(p, snap.id)
  assert.equal(separate(p, snap).triggerFrom, hand.id)
  assert.equal(pasteMovement(p, data).source.triggerFrom, hand.id)
  const foreign = instrument([8]).p
  assert.equal(pasteMovement(foreign, data).source.triggerFrom, undefined)
  paste(foreign, copyParts(p, p.parts))
  assert.equal(foreign.mods.at(-1).triggerFrom, foreign.parts.at(-1).sources[0].id)
  validate(foreign)
  remove(p, p.parts[1])
  assert.ok(p.mods.every((m) => !m.triggerFrom))
  validate(p)
})
