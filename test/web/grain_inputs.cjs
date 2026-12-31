'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { engine, math, renderNote } = require('./setup.cjs')
const { playback } = require('../../src/host/playback.js')
const { host } = require('./support/host.cjs')
const { hitLaunch, grainRead, isImpactSource } = require('../../src/knf/patch/catalog.js')
const { available } = require('../../src/editor/model/assignment.js')
const { publish } = require('../../src/editor/model/automation.js')
const { branch } = require('../../src/editor/model/branch.js')
const { changes } = require('../../src/editor/model/changes.js')
const { exchangeChoice } = require('../../src/editor/model/choices.js')
const { hitPairs, hitChoice } = require('../../src/editor/model/hit_choices.js')
const {
  alternateHits,
  chooseHits,
  hitPartner,
  hitGrid,
  shiftHits,
  simplifyHits
} = require('../../src/editor/model/hit_pattern.js')
const {
  addPad,
  addPart,
  addSource,
  insert,
  remove,
  replace,
  route
} = require('../../src/editor/model/compose.js')
const { contact } = require('../../src/editor/model/contact.js')
const { contactEdit, strikeContacts } = require('../../src/editor/model/contact_edit.js')
const { build } = require('../../src/editor/model/create.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { addWire, sourceTree } = require('../../src/editor/model/oscillators.js')
const { copy, grainPlayers, incoming, read, write } = require('../../src/editor/model/patch.js')
const { forStroke } = require('../../src/editor/model/selection.js')
const { Session } = require('../../src/editor/model/session.js')
const { grainSequence, windowPath } = require('../../src/editor/modules/contact/windows.js')
const {
  copyInsert,
  copyParts,
  copySource,
  paste,
  pasteInsert,
  pasteSource
} = require('../../src/editor/model/transfer.js')

test('Grain windows agree on the played hits when the drawing and recording use different clocks', () => {
  const contacts = [78, 0, 195].map((at) => contact.make([], at))
  const hits = contacts.map((point) => math.contact({ spacing: 2, stretch: 1.5 }, point))
  const player = { first: 1, every: 2, skew: 20, size: 90 }
  const played = grainSequence(hits, player, 48000)
  const drawn = grainSequence(hits, player, 48000, hits[0].time)
  assert.equal(played.length, 675)
  assert.equal(drawn.size, 30)
  assert.deepEqual(
    drawn.rows.map((p) => p.start),
    [78, 0, 195]
  )
  assert.deepEqual(
    drawn.rows.map((p) => p.active),
    [false, true, true]
  )
  for (const i of contacts.keys()) {
    const path = (sequence) => windowPath(sequence, i, (x) => x / sequence.length)
    assert.deepEqual(path(played), path(drawn))
  }
})

test('Grains count the hits in time order, including those before the player enters', () => {
  const p = build('Alternating')
  const contacts = [60, 0, 20, 80, 40, 100].map((at) => contact.make([], at))
  const part = addPart(p, 'contact', 'Palm', '', { level: 0, contacts })
  const [hand] = part.sources
  const settings = {
    triggerFrom: hand.id,
    clock: grainRead,
    gate: hitLaunch,
    spray: 0,
    size: 7,
    seek: 11
  }
  const player = addSource(p, part, 'take', settings)
  const hear = () => renderNote(p, { keys: [60], frames: 5760 })
  const all = hear()
  assert.ok(all.some(Boolean))
  player.direction = 2
  assert.ok(!available(new Session(p), player, 'direction'))
  assert.deepEqual(hear(), all)
  for (const [first, every, hitMask = 1] of [
    [1, 2],
    [2, 2],
    [3, 1],
    [2, 3],
    [7, 8],
    [1, 6, 0b110010],
    [2, 3, 0b101],
    [1, 4, 0]
  ]) {
    Object.assign(player, { first, every, hitMask })
    const audio = hear()
    for (let i = 0; i < 6; ++i) {
      const played = audio.subarray(i * 960, (i + 1) * 960).some(Boolean)
      assert.equal(played, math.playsHit(i + 1, player))
    }
  }
  Object.assign(player, { first: 2, every: 2, hitMask: 1 })
  const other = addSource(p, part, 'take', { ...settings, every: 2 })
  assert.deepEqual(hear(), all)

  player.on = other.on = 0
  const a = host(p)
  a.on(60)
  a.run(50)
  a.change(player, 'on', 1)
  const late = a.run(70)
  assert.ok(late.subarray(480, 960).some(Boolean))
  assert.ok(late.subarray(1440, 1920).every((x) => !x))
  assert.ok(late.subarray(2400, 2880).some(Boolean))
})

test('Overlapping grains keep the pitch of each hit and meet the same point in the recording', () => {
  const p = build('Rungs')
  const contacts = [880, 440].map((hz, i) => ({ ...contact.make([], i * 18), hz }))
  const part = addPart(p, 'contact', 'Keys', '', { level: 0, contacts })
  const settings = {
    triggerFrom: part.sources[0].id,
    clock: grainRead,
    gate: hitLaunch,
    root: 69,
    spray: 0,
    skew: 50,
    size: 32,
    seek: 11
  }
  const take = addSource(p, part, 'take', settings)
  const hear = () => renderNote(p, { keys: [69], frames: 3072 })
  const unison = hear()
  take.pitchSource = 1
  const chord = hear()
  assert.notDeepEqual(chord, unison)
  take.track = 0
  assert.deepEqual(hear(), unison)

  // Two separate players, tuned an octave apart, should sound identical.
  Object.assign(take, { pitchSource: 0, track: 100, pitch: 12, every: 2 })
  addSource(p, part, 'take', { ...settings, first: 2, every: 2 })
  assert.ok(hear().every((x, i) => Math.abs(x - chord[i]) < 1e-7))
})

test('Two interleaved players preserve a scattered Dust performance exactly', () => {
  const p = build('Handoff')
  const part = addPart(p, 'dust', 'Stream', '', { level: 0, rate: 18, scatter: 88 })
  const [hand] = part.sources
  const settings = {
    triggerFrom: hand.id,
    clock: grainRead,
    gate: hitLaunch,
    spray: 0,
    size: 6,
    seek: 11
  }
  const player = addSource(p, part, 'take', settings)
  const hear = () => renderNote(p, { keys: [60], frames: 24000 })
  const all = hear()
  player.pitchSource = 1
  player.direction = 1
  assert.ok(!available(new Session(p), player, 'pitchSource'))
  assert.ok(!available(new Session(p), player, 'direction'))
  assert.deepEqual(hear(), all)
  player.every = 2
  assert.notDeepEqual(hear(), all)
  addSource(p, part, 'take', { ...settings, first: 2, every: 2 })
  assert.deepEqual(hear(), all)
})

test('An alternate recording keeps the hand and PM destination on one stroke', () => {
  const p = build('Two skins', 'Drum')
  const pad = addPad(p, 'Hand', 48)
  const part = addPart(p, 'contact', 'Body', pad.id, { level: 0 })
  const [hand] = part.sources
  const take = addSource(p, part, 'take', {
    clock: grainRead,
    gate: hitLaunch,
    triggerFrom: hand.id,
    level: 0
  })
  const tone = addSource(p, part, 'osc')
  const wire = addWire(p, part, take, tone, { depth: 19 })
  const b = pad.id + 'B'
  write(p, hand, 'contacts', [contact.make(), contact.make(hand.contacts, 42)], b)
  write(p, wire, 'depth', 27, b)
  write(p, take, 'seek', 13, b)
  const s = new Session(p)
  s.select(pad.id, 'A')
  const one = s.byId.get(take.id)
  assert.equal(hitPairs(s, one).alternate, undefined)
  s.select(pad.id, 'B')
  const id = [...media.rows.keys()].find((asset) => asset !== one.asset.id)
  const option = hitPairs(s, one).alternate(id)
  const trial = option.hear().patch
  assert.deepEqual(s.p, p)
  const two = option.commit()
  assert.deepEqual(s.p, trial)
  assert.equal(s.group[0].sources.length, 4)
  assert.equal(two.triggerFrom, hand.id)
  assert.equal(two.asset.id, id)
  assert.equal(two.name, media.rows.get(id).name)
  assert.equal(two.seek, 13)
  assert.equal(two.level, 0)
  const send = s.group[0].wires.find((w) => w.from === two.id)
  assert.equal(send.to, tone.id)
  assert.equal(s.val(send, 'depth'), 27)
  assert.equal(s.val(send, 'on'), 1)
  assert.equal(s.val(one, 'every'), 2)
  assert.equal(s.val(two, 'on'), 1)
  assert.equal(s.val(two, 'first'), 2)
  assert.equal(s.val(two, 'every'), 2)
  assert.equal(hitPairs(s, two).alternate, undefined)
  s.select(pad.id, 'A')
  assert.equal(s.val(one, 'every'), 1)
  assert.equal(s.val(send, 'on'), 0)
  assert.equal(s.val(two, 'on'), 0)
  s.undo()
  assert.deepEqual(s.p, p)
})

test('A return recording splits one rake on one drum stroke, in a single edit', () => {
  const p = build('Brush', 'Drum')
  const pad = addPad(p, 'Hand', 48)
  const part = addPart(p, 'contact', 'Sweep', pad.id, { clock: 1, level: 0 })
  const [hand] = part.sources
  const take = addSource(p, part, 'take', {
    clock: grainRead,
    gate: hitLaunch,
    triggerFrom: hand.id,
    pitchSource: 1,
    size: 62
  })
  const s = new Session(p)
  s.select(pad.id, 'B')
  const out = s.byId.get(take.id)
  const id = [...media.rows.keys()].find((asset) => asset !== take.asset.id)
  const option = hitPairs(s, out).returning(id)
  const trial = option.hear()
  assert.equal(trial.scope, 'B')
  assert.deepEqual(s.p, p)
  const back = option.commit()
  assert.deepEqual(s.p, trial.patch)
  assert.equal(s.val(out, 'direction'), 1)
  assert.equal(s.val(back, 'direction'), 2)
  assert.equal(back.triggerFrom, hand.id)
  assert.equal(back.asset.id, id)
  assert.equal(back.pitchSource, 1)
  assert.equal(back.size, 62)
  assert.equal(hitPairs(s, out).returning, undefined)
  assert.equal(typeof hitPairs(s, back).alternate, 'function')
  s.select(pad.id, 'A')
  assert.equal(s.val(out, 'direction'), 0)
  assert.equal(s.val(back, 'on'), 0)
  s.undo()
  assert.deepEqual(s.p, p)
})

test('Alternating an existing subdivision only divides its own turns', () => {
  const p = build('Roll')
  const part = addPart(p, 'dust', 'Palm', '', { level: 0 })
  const take = addSource(p, part, 'take', {
    clock: grainRead,
    gate: hitLaunch,
    triggerFrom: part.sources[0].id,
    first: 2,
    every: 3
  })
  const s = new Session(p)
  const one = s.byId.get(take.id)
  assert.equal(hitPairs(s, one).returning, undefined)
  const two = hitPairs(s, one).alternate(take.asset.id).commit()
  for (let i = 1; i <= 24; ++i) {
    const count = Number(math.playsHit(i, one)) + Number(math.playsHit(i, two))
    assert.equal(count, Number(math.playsHit(i, take)))
  }
  const three = hitPairs(s, one).alternate(take.asset.id).commit()
  assert.equal(three.every, 12)
  assert.equal(hitPairs(s, one).alternate, undefined)
})

test('Shift a whole rhythm within the cycle, including its last hit', () => {
  assert.equal(shiftHits(0b1001100, 7, 1), 0b0011001)
  assert.equal(shiftHits(0b0011001, 7, -1), 0b1001100)
  assert.equal(shiftHits(0x8001, 16, 1), 3)
  assert.equal(shiftHits(0x8001, 3, -1), 4)
  assert.equal(shiftHits(0xffff, 1, 1), 1)
})

test('Picked hits count in playing order and retain a simple division where possible', () => {
  const p = build('Echoes', 'Drum')
  const pad = addPad(p, 'Clap', 46)
  const contacts = [60, 0, 20, 80, 40, 100].map((at) => contact.make([], at))
  const part = addPart(p, 'contact', '', pad.id, { contacts, level: 0 })
  const take = addSource(p, part, 'take', {
    clock: grainRead,
    gate: hitLaunch,
    triggerFrom: part.sources[0].id,
    first: 2,
    every: 2
  })
  const s = new Session(p)
  s.select(pad.id, 'B')
  const grid = hitGrid(take, 6)
  assert.deepEqual(grid, { first: 1, every: 6, hitMask: 0b101010 })
  assert.deepEqual(simplifyHits(grid), { first: 2, every: 2, hitMask: 1 })
  grid.hitMask = 0b110010
  const trial = chooseHits(s, s.byId.get(take.id), grid)
  const heard = trial.hear()
  const player = trial.commit()
  assert.deepEqual(s.p, heard.patch)
  assert.deepEqual([...contact.played(contacts, grid)], [2, 3, 5])
  assert.equal(s.val(player, 'hitMask'), grid.hitMask)
  assert.equal(s.val(player, 'every'), 6)
  s.select(pad.id, 'A')
  assert.equal(s.val(player, 'hitMask'), 1)
  assert.equal(s.val(player, 'every'), 2)
  s.undo()
  assert.deepEqual(s.p, p)
})

test('Giving the other hits to a second sound is optional and undoes as one stroke', () => {
  const p = build('Answers', 'Drum')
  const pad = addPad(p, 'Clap', 46)
  const part = addPart(p, 'dust', '', pad.id)
  const pair = [1, 2].map((first) =>
    addSource(p, part, 'take', {
      clock: grainRead,
      gate: hitLaunch,
      triggerFrom: part.sources[0].id,
      first,
      every: 2
    })
  )
  const s = new Session(p)
  s.select(pad.id, 'B')
  const [a, b] = pair.map((m) => s.byId.get(m.id))
  const picked = { first: 1, every: 7, hitMask: 0b0110010 }
  assert.deepEqual(chooseHits(s, a).hear().patch, p)
  const alone = chooseHits(s, a, picked).hear().patch.local[s.local]
  assert.equal(alone[a.id + '.hitMask'], picked.hitMask)
  assert.equal(alone[b.id + '.hitMask'], undefined)
  const partner = hitPartner(s, a)
  assert.deepEqual(partner, { player: b, split: true })
  const trial = chooseHits(s, a, picked, partner)
  const heard = trial.hear()
  trial.commit()
  assert.deepEqual(s.p, heard.patch)
  assert.equal(s.val(a, 'hitMask'), picked.hitMask)
  assert.equal(s.val(b, 'hitMask'), 0b1001101)
  assert.equal(s.val(b, 'first'), 1)
  s.select(pad.id, 'A')
  assert.equal(s.val(b, 'first'), 2)
  assert.equal(s.val(b, 'hitMask'), 1)
  s.undo()
  assert.deepEqual(s.p, p)
})

test('Alternate an uneven selection across the loop without doubling or dropping a hit', () => {
  for (const every of [3, 5, 8, 11, 16]) {
    for (const hitMask of [1, 3, 7, 0b110010, 0x8001, 0x8179]) {
      const rule = { first: 2, every, hitMask }
      for (const count of [16, Infinity]) {
        const turns = alternateHits(rule, count)
        const total = Math.min(count, 80)
        const active = Array.from({ length: total }, (_, i) => i + 1).filter((n) =>
          math.playsHit(n, rule)
        )
        const perCycle = active.filter((n) => n < rule.first + every).length
        if (active.length < 2 || (count === Infinity && every > 8 && perCycle % 2)) {
          assert.equal(turns, undefined)
          continue
        }
        for (let n = 1; n <= total; ++n) {
          const which = active.indexOf(n) % 2
          for (const i of [0, 1]) assert.equal(math.playsHit(n, turns[i]), i === which)
        }
      }
    }
  }
})

test('A stroke chooses its own launch mode while sharing the Contact link', () => {
  const p = build('Hits', 'Drum')
  const pad = addPad(p, 'Rim', 48)
  const part = addPart(p, 'take', 'Body', pad.id)
  publish(p, part.sources[0], 1, 'gate')
  const s = new Session(p)
  s.select(pad.id, 'B')
  const take = s.group[0].sources[0]
  const choose = hitChoice(s, 'contact', take)
  const trial = choose.hear().patch
  assert.deepEqual(s.p, p)
  choose.commit()
  const input = s.byId.get(take.triggerFrom)
  assert.deepEqual(s.p, trial)
  assert.equal(input.level, 0)
  assert.equal(take.triggerFrom, input.id)
  assert.deepEqual(grainPlayers(s.group[0], input), [take])
  assert.equal(s.val(take, 'clock'), grainRead)
  assert.equal(s.val(take, 'gate'), hitLaunch)
  assert.ok(available(s, take, 'speed') && available(s, take, 'skew'))
  assert.ok(available(s, take, 'pitchSource'))
  assert.ok(!available(s, take, 'trigger') && !available(s, take, 'density'))
  assert.equal(read(s.p, take, 'clock', pad.id + 'A'), 0)
  assert.ok(s.reflect(take.id, 'gate', 1))
  assert.equal(s.val(take, 'gate'), hitLaunch)
  const connected = copy(s.p)
  s.update(take, 'gate', 2)
  assert.ok(!available(s, take, 'pitchSource'))
  assert.deepEqual(changes(connected, s.p), [
    { id: take.id, key: 'gate', value: 2, scope: pad.id + 'B' }
  ])
  assert.equal(take.triggerFrom, input.id)
  hitChoice(s, input, take).commit()
  assert.deepEqual(s.p, connected)
  hitChoice(s, null, take).commit()
  assert.equal(changes(connected, s.p), null)
  assert.equal(take.triggerFrom, undefined)
  assert.equal(s.val(take, 'gate'), hitLaunch)
  s.undo()
  assert.equal(s.byId.get(take.id).triggerFrom, input.id)
  s.undo(true)
  assert.equal(s.byId.get(take.id).triggerFrom, undefined)
})

test('A bounced selection keeps the receiving sample in the headphones', () => {
  const p = build('Rattle', 'Voice')
  const part = addPart(p, 'take', 'Grains')
  const input = addSource(p, part, 'contact', { level: 0 })
  const take = part.sources[0]
  Object.assign(take, { triggerFrom: input.id, clock: grainRead, gate: hitLaunch })
  const s = new Session(p)
  s.monitor = take.id
  s.band = 'contact'

  const drawing = [contact.make(), contact.make([], 47)]
  const trial = contactEdit(s, s.byId.get(input.id), 'Add hit', drawing, [1]).hear()
  assert.equal(trial.monitor, take.id)
  assert.equal(trial.band, 'contact')
  assert.deepEqual(trial.index, [1])
  assert.deepEqual(trial.parts[0].sources[1].contacts, drawing)
  assert.deepEqual(s.p, p)
})

test('Striking a stopped Rake uses the chosen pitches even before the reader takes its first turn', () => {
  const p = build('Study')
  const contacts = [220, 440, 660].map((hz, i) => ({ ...contact.make([], i * 67), hz }))
  const part = addPart(p, 'contact', 'Hand', '', { level: 0, clock: 1, contacts })
  const hand = part.sources[0]
  const take = addSource(p, part, 'take', {
    triggerFrom: hand.id,
    clock: grainRead,
    gate: hitLaunch,
    pitchSource: 1,
    first: 3,
    every: 2
  })
  const s = new Session(p)
  const hear = (indices, playing) =>
    strikeContacts(s, s.byId.get(hand.id), s.byId.get(take.id), indices, playing)
  const hit = hear([1, 2])
  assert.equal(hit.key, 60)
  assert.equal(hit.monitor, take.id)
  const [preview] = hit.parts[0].sources
  assert.equal(preview.contacts[0].level, 0)
  assert.deepEqual(
    preview.contacts.slice(1).map(({ at, hz }) => [at, hz]),
    [
      [0, 440],
      [0, 660]
    ]
  )
  const play = (patch) => renderNote(patch, { keys: [60], frames: 2048 })
  assert.ok(play(hit.patch).some(Boolean))
  assert.notDeepEqual(play(hit.patch), play(hear([1]).patch))
  const running = hear([0], true)
  assert.deepEqual(running.index, [0])
  assert.equal(running.band, 'contact')
  assert.deepEqual(running.patch, p)
  assert.deepEqual(s.p, p)
})

test('Hear plays the chosen taps through their pad and headphones isolate the drawing', () => {
  const p = build('Rim', 'Drum')
  const pad = addPad(p, 'Edge', 42)
  const part = addPart(p, 'contact', 'Stick', pad.id)
  const hand = part.sources[0]
  const scope = pad.id + 'B'
  write(
    p,
    hand,
    'contacts',
    [8, 12, 43].map((at) => contact.make([], at)),
    scope
  )
  const s = new Session(p)
  s.select(pad.id, 'B')
  const source = s.byId.get(hand.id)
  for (const playing of [true, false]) {
    const heard = strikeContacts(s, source, source, [1, 2], playing)
    assert.equal(heard.solo, pad.id)
    assert.equal(heard.monitor, hand.id)
    assert.equal(heard.band, 'strike')
    assert.deepEqual(heard.index, [1, 2])
    assert.deepEqual(heard.patch, p)
  }
  s.monitor = source.id
  s.band = 'contact'
  const hit = strikeContacts(s, source, source, [1, 2])
  const preview = hit.parts[0].sources[0]
  assert.equal(hit.pad.id, pad.id)
  assert.deepEqual(
    read(hit.patch, preview, 'contacts', scope)
      .filter((row) => row.level)
      .map((row) => row.at),
    [0, 31]
  )
  assert.deepEqual(preview.contacts, hand.contacts)
  assert.deepEqual(s.p, p)
})

test('A selected contact keeps its original place in the rhythm during preview', async () => {
  const p = build('Skip')
  const part = addPart(p, 'contact', 'Hand')
  const hand = part.sources[0]
  const player = addSource(p, part, 'take', {
    triggerFrom: hand.id,
    clock: grainRead,
    gate: hitLaunch,
    every: 2,
    first: 2
  })
  const s = new Session(p)
  s.monitor = player.id
  s.band = 'contact'
  const taps = [50, 0, 25, 75].map((at) => contact.make([], at))
  const pattern = contact.played(taps, player, 48)
  assert.deepEqual([...pattern], [2, 3])
  const hear = (i) => contactEdit(s, s.byId.get(hand.id), 'Try bounce', taps, [i]).hear()
  const synth = engine(48000)
  const audio = playback({ started: true }, {})
  audio.attach(synth.message)
  audio.program(s.p, '', { restart: true })
  audio.listen(player.id, 'contact', [3])
  for (const i of [0, 2]) {
    const trial = hear(i)
    audio.audition(trial.patch, trial)
    await audio.hit({ key: 60, v: 110, id: 'hit' + i })
    const samples = new Float32Array(6144)
    synth.render(samples, new Float32Array(samples.length))
    assert.equal(samples.some(Boolean), pattern.has(i))
    const [number] = contact.atStrike(taps, [i], 48).hitNumbers
    assert.equal(math.playsHit(number, player), pattern.has(i))
  }
  audio.audition(null)
  assert.deepEqual(s.p, p)
})

test('Borrowing brings the Contact timing and its motion without doubling the direct hit', () => {
  const p = build('Hits', 'Drum')
  const pad = addPad(p, 'Rim', 48)
  const part = addPart(p, 'contact', 'Body', pad.id)
  const input = part.sources[0]
  const take = addSource(p, part, 'take', { triggerFrom: input.id, clock: grainRead })
  write(p, take, 'gate', hitLaunch, pad.id + 'B')
  write(p, input, 'contacts', [contact.make([], 27)], pad.id + 'B')
  route(p, 'velocity', input, 'stretch', 0.2)
  route(p, 'velocity', input, 'level', 10)
  const bundle = copySource(p, part, take)
  assert.equal(sourceTree(part, take)[0].size, 2)

  const dest = build('Voice')
  const b = addPart(dest, 'contact')
  const { node, sources } = pasteSource(dest, forStroke(bundle, 'B'), b)
  const driver = sources.find((m) => m.id === node.triggerFrom)
  assert.notEqual(driver, b.sources[0])
  assert.equal(node.gate, hitLaunch)
  assert.equal(driver.contacts[0].at, 27)
  assert.equal(driver.level, 0)
  assert.equal(incoming(dest, driver.id, 'level')[0].on, 0)
  assert.equal(incoming(dest, driver.id, 'stretch')[0].on, 1)
  assert.deepEqual(media.open(media.pack(dest)).patch, dest)
})

test('Shared grain timing moves with both readers and a copied filter path takes it once', () => {
  const p = build('Pair')
  const part = addPart(p)
  const input = addSource(p, part, 'contact')
  const settings = { clock: grainRead, gate: hitLaunch, triggerFrom: input.id }
  const a = addSource(p, part, 'take', settings)
  const b = addSource(p, part, 'take', settings)
  const moved = branch.separate(p, part, a)
  assert.deepEqual(moved.sources, [input, a, b])
  const clone = paste(p, copyParts(p, [moved]))
  const [next] = clone.sources.filter(isImpactSource)
  assert.notEqual(next.id, input.id)
  assert.equal(grainPlayers(clone, next).length, 2)

  const pair = insert(p, moved, 'parallel')
  insert(p, pair.lanes[0], 'filter', { driver: a.id, fm: 5 })
  insert(p, pair.lanes[1], 'sweep', { driver: b.id, fm: -7 })
  const copied = pasteInsert(p, copyInsert(p, pair), part)
  const [sender] = part.sources.filter(isImpactSource)
  assert.notEqual(sender.id, input.id)
  assert.equal(part.sources.length, 4)
  assert.deepEqual(
    grainPlayers(part, sender).map((m) => m.id),
    copied.lanes.map((lane) => lane.fx[0].driver)
  )
  validate(p)
})

test('Borrowing just the timing source brings up its level unless it has a gesture', () => {
  const p = build('Hits')
  const part = addPart(p, 'contact', 'Attack', '', { level: 0 })
  const input = part.sources[0]
  addSource(p, part, 'take', { triggerFrom: input.id })
  const dest = addPart(p)
  const borrow = () => pasteSource(p, copySource(p, part, input), dest).node
  assert.ok(borrow().level > 0)
  route(p, 'velocity', input, 'level', 35)
  assert.equal(borrow().level, 0)
  assert.equal(dest.sources.length, 3)
})

test('Connecting from Dust or Sample previews the same edit as commit', () => {
  const p = build('Flurry')
  addPart(p, 'dust', 'Wind', '', { level: 0, rate: 24 })
  const s = new Session(p)
  const [dust] = s.group[0].sources
  const connect = hitChoice(s, dust)
  const trial = connect.hear().patch
  assert.equal(s.group[0].sources.length, 1)
  const take = connect.commit()
  assert.deepEqual(s.p, trial)
  assert.equal(take.triggerFrom, dust.id)
  assert.equal(take.clock, grainRead)
  assert.equal(take.gate, hitLaunch)
  const sound = () => renderNote(s.p, { keys: [48], frames: 6000 })
  const playing = sound()
  assert.ok(playing.some(Boolean))
  s.swapModule(dust, 'noise')
  assert.ok(sound().every((x) => !x))
  s.swapModule(dust, 'dust')
  assert.deepEqual(sound(), playing)

  const next = hitChoice(s, 'dust', take)
  const preview = next.hear().patch
  next.commit()
  assert.deepEqual(s.p, preview)
  assert.notEqual(dust.id, take.triggerFrom)
  assert.equal(s.byId.get(take.triggerFrom).level, 0)
  const copy = copySource(s.p, s.group[0], take)
  const [reader, input] = pasteSource(s.p, copy, s.group[0]).sources
  assert.equal(input.kind, 'dust')
  assert.equal(reader.triggerFrom, input.id)
  assert.notEqual(input.id, take.triggerFrom)
  validate(s.p)
})

test('A parked Contact goes quiet, reconnects on restore and clears on removal', () => {
  const p = build('Hits')
  const part = addPart(p, 'take')
  const other = addPart(p, 'contact')
  other.on = 0
  const s = new Session(p)
  const take = s.group[0].sources[0]
  assert.throws(() => hitChoice(s, s.group[1].sources[0], take), /same part/)
  assert.throws(() => hitChoice(s, take, take), /same part/)
  hitChoice(s, 'contact', take).commit()
  const input = s.byId.get(take.triggerFrom)
  const hit = () => renderNote(s.p, { keys: [48], frames: 4800 })
  const sound = hit()
  assert.ok(sound.some((x) => Math.abs(x) > 0.001))
  const choice = (node, kind) => exchangeChoice(s, node, kind)
  assert.deepEqual(choice(input, 'osc').hits, [{ from: input, to: take }])
  assert.deepEqual(choice(input, 'dust').hits, [])
  s.swapModule(input, 'osc')
  assert.equal(take.triggerFrom, input.id)
  assert.ok(hit().every((x) => !x))
  s.swapModule(take, 'wave')
  input.follows = take.id
  const bundle = copySource(s.p, s.group[0], take)
  const { sources } = pasteSource(s.p, bundle, s.group[1])
  const [copyTake, copyInput] = sources
  assert.equal(sources.length, 2)
  assert.equal(copyInput.follows, copyTake.id)
  assert.equal(copyTake.variants.take.triggerFrom, copyInput.id)
  replace(s.p, copyTake, 'take')
  remove(s.p, copyInput)
  assert.equal(copyTake.triggerFrom, undefined)
  assert.deepEqual(choice(take, 'take').restored.hits, [])
  s.swapModule(take, 'take')
  assert.equal(choice(input, 'dust').restored.hits[0].to, take)
  s.swapModule(input, 'contact')
  assert.deepEqual(hit(), sound)
  s.swapModule(take, 'noise')
  remove(s.p, input)
  assert.equal(take.variants.take.triggerFrom, undefined)
  validate(s.p)
})
