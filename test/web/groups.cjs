'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const strike = require('./support/render.cjs')
const { play, aligned, difference } = require('./support/stereo.cjs')
const { host } = require('./support/host.cjs')
const { library } = require('./setup.cjs')
const { groups } = require('../../src/editor/model/groups.js')
const { chain } = require('../../src/editor/model/chain.js')
const { build } = require('../../src/editor/model/create.js')
const { Session } = require('../../src/editor/model/session.js')
const { copy } = require('../../src/editor/model/patch.js')
const {
  addPad,
  addPart,
  insert,
  remove,
  route,
  addMod
} = require('../../src/editor/model/compose.js')
const { changes } = require('../../src/editor/model/changes.js')
const { validate } = require('../../src/editor/model/material.js')
const { copyParts, localParts, paste } = require('../../src/editor/model/transfer.js')
const { limits } = require('../../src/knf/patch/catalog.js')

function chord() {
  const p = build('Reeds')
  const a = addPart(p, 'osc', 'Reed', '', { shape: 0, pitch: -7 }, { s: 90, pan: -48 })
  const b = addPart(p, 'osc', 'Air', '', { shape: 1, pitch: 5 }, { s: 80, pan: 23 })
  const low = addPart(p, 'osc', 'Bass', '', { shape: 2, pitch: -12 }, { s: 90, pan: 36 })
  p.main.level = -24
  return { p, a, b, low }
}

const frames = 3217
const render = (p, probe, band) => play(p, probe, band)(frames)
const sum = (a, b) => a.map((v, i) => v + b[i])

test('Taking a voice fades its send without affecting a held bass or the new attack', () => {
  const p = build('Overlap')
  p.main.voices = 2
  p.main.level = -18
  const tone = { shape: 0, width: 0 }
  const tail = { a: 0.5, s: 100, r: 400 }
  const bass = addPart(p, 'osc', 'Bass', '', tone, { ...tail, pan: -100 })
  const high = addPart(p, 'osc', 'Top', '', tone, { ...tail, pan: 100 })
  bass.keyHigh = 47
  high.keyLow = 48
  const wet = groups.addReturn(p, 'Room')
  groups.send(p, high, wet, { from: high.sources[0].id, level: 100 })
  const playKeys = (old, fresh, block) => {
    high.keyHigh = fresh ? 127 : 59
    const a = host(p)
    a.on(38, 'bass')
    if (old) a.on(54, 'chord')
    a.run(137)
    if (old) a.off('chord')
    const before = a.render(240)[1].at(-1)
    a.on(66, 'new')
    const [left, right] = a.render(256, block)
    return { before, left, right }
  }
  const together = playKeys(true, true, 13)
  const fading = playKeys(true, false, 128)
  const fresh = playKeys(false, true, 128)
  assert.deepEqual(together.left, fresh.left)
  assert.ok(Math.abs(fading.right[0]) > 0.001)
  assert.ok(Math.abs(fading.right[0] - fading.before) < 1e-6)
  assert.equal(fading.right.at(-1), 0)
  assert.ok(difference(together.right, sum(fading.right, fresh.right)) < 1e-6)
})

test('following a send reaches the last stage or the chosen source across a moving amp', () => {
  const { p, a } = chord()
  const lane = groups.addReturn(p, 'Room')
  const out = groups.send(p, a, lane)
  const dry = groups.send(p, a, lane, { from: a.sources[0].id })
  assert.equal(groups.origin(a, out), a.amp)

  const effect = insert(p, a, 'drive')
  assert.equal(groups.origin(a, out), effect)
  assert.equal(groups.origin(a, dry), a.sources[0])
  a.preAmp = 1
  assert.equal(groups.origin(a, out), a.amp)
  assert.equal(groups.origin(a, dry), a.sources[0])
})

test('two parts drive one common nonlinear insert while the bass goes straight through', () => {
  const { p, a, b, low } = chord()
  const dry = render(p)
  const drive = { drive: 29, type: 1, mix: 100 }
  const bass = copy(p)
  bass.parts.splice(0, 2)
  const untouched = render(bass)
  const matched = aligned(bass)(frames)
  const pair = copy(p)
  pair.parts.pop()
  insert(pair, null, 'drive', drive)
  const together = render(pair)
  const separate = copy(pair)
  separate.bus = []
  for (const part of separate.parts) insert(separate, part, 'drive', drive)
  assert.ok(difference(together.samples, render(separate).samples) > 1e-3)

  const wind = groups.add(p, [a, b], 'Wind')
  assert.deepEqual(groups.members(p), [low])
  const effect = insert(p, wind, 'drive', drive)
  const mixer = groups.mixer(p)
  const before = render(p, mixer, 'input')
  const heard = render(p, wind)
  const all = render(p)
  const nested = chain.split(p, effect)
  const still = render(p)
  for (const channel of ['samples', 'right']) {
    assert.deepEqual(before[channel], dry[channel])
    assert.deepEqual(heard[channel], together[channel])
    assert.deepEqual(all[channel], still[channel])
    assert.ok(difference(all[channel], sum(matched[channel], together[channel])) < 1e-7)
  }

  wind.on = 0
  assert.deepEqual(render(p).samples, untouched.samples)
  assert.deepEqual(render(p, nested).samples, together.samples)
  mixer.mix = 0
  assert.deepEqual(render(p).samples, dry.samples)
})

test('group inputs follow identity through reorder, migration, level changes and removal', () => {
  const { p, a, b, low } = chord()
  const x = groups.add(p, [a], 'Centre')
  const y = groups.add(p, [b], 'Side')
  const z = groups.add(p, [low], 'Floor')
  insert(p, y, 'room')
  const weight = addMod(p, 'macro', 'Balance', { value: 50 })
  route(p, weight, x, 'level', -50)
  const bass = render(p, z)
  const delayed = render(p, y)
  const saved = copy(p)
  x.level = 73
  assert.deepEqual(changes(saved, p), [{ id: x.id, key: 'level', value: 73, scope: '' }])
  x.on = 0
  groups.lanes(p).reverse()
  assert.deepEqual(render(p, z).right, bass.right)
  assert.deepEqual(render(p, y).samples, delayed.samples)

  const before = copy(p)
  groups.setMembers(p, y, [low, a])
  assert.equal(changes(before, p), null)
  assert.deepEqual(groups.members(p, y), [a, low])
  assert.deepEqual(groups.members(p), [b])
  assert.equal(groups.destination(p, b), undefined)
  assert.deepEqual(groups.members(p, x), [])
  assert.deepEqual(groups.members(p, z), [])
  for (const group of [x, y, z]) assert.ok(remove(p, group))
  validate(p)
  assert.equal(p.links.length, 0)
  assert.equal(p.bus.length, 0)
  assert.ok(p.parts.every((part) => !part.output))
})

test('reassigning a held note eases into a group and undo follows the current balance', () => {
  const p = build('Move')
  const a = addPart(
    p,
    'osc',
    'Sine',
    '',
    { shape: 0, width: 0, pitch: -12 },
    { a: 1, d: 1, s: 100 }
  )
  const quiet = groups.add(p, [], 'Quiet')
  quiet.level = 0
  groups.add(p, [], 'Spare')

  const run = play(p)
  const reference = play(copy(p))
  const { post } = run(1303)
  reference(1303)
  const update = () => post({ type: 'program', patch: p })
  const check = (frames, gain) => {
    const actual = run(frames)
    const dry = reference(frames)
    for (const key of ['samples', 'right']) {
      const expected = dry[key].map((v, i) => v * gain(i))
      assert.ok(difference(actual[key], expected) < 1e-7)
    }
  }

  groups.assign(p, [a], quiet)
  update()
  const fade = 192 // 4 ms at 48 kHz
  check(37, (i) => 1 - i / fade)
  groups.lanes(p).reverse()
  update()
  check(29, (i) => 1 - (37 + i) / fade)
  groups.assign(p, [a], null)
  update()
  check(127, (i) => Math.min(1, 1 - (66 - i) / fade))

  groups.assign(p, [a], quiet)
  update()
  post({ type: 'on', key: 63, v: 91, id: 'fresh' })
  check(420, (i) => Math.max(0, 1 - i / fade))
})

test('a local duplicate keeps its group and borrowing into another instrument ignores coincident ids', () => {
  const { p, a, b } = chord()
  const shared = groups.add(p, [a, b], 'Body')
  const clone = paste(p, localParts(p, [a]))
  assert.equal(groups.destination(p, clone), shared)
  const other = chord()
  const unrelated = groups.add(other.p, [other.a], 'Drift')
  assert.equal(shared.id, unrelated.id)
  const borrowed = paste(other.p, copyParts(p, [a]))
  assert.equal(groups.destination(other.p, borrowed), undefined)
  validate(other.p)
  validate(p)
})

test('groups receive only parts and can only precede the shared chain', () => {
  const { p, a, b } = chord()
  const filter = insert(p, null, 'filter')
  const group = groups.add(p, [b], 'Together')
  const branch = insert(p, group, 'parallel')
  const invalid = (mutate) => {
    const data = copy(p)
    mutate(data)
    assert.throws(() => validate(data))
  }
  invalid((q) => q.bus.reverse())
  invalid((q) => q.parts[0].fx.push(q.bus.shift()))
  invalid((q) => q.bus[0].lanes.splice(0))
  invalid((q) => (q.parts[0].output = filter.id))
  invalid((q) => (q.parts[0].output = branch.lanes[0].id))
  assert.throws(() => chain.move(p, filter, p.bus, 0))
  assert.throws(() => chain.split(p, p.bus[0]))
  assert.throws(() => chain.move(p, p.bus[0], a.fx))
  while (groups.canAdd(p)) groups.add(p, [])
  assert.equal(groups.lanes(p).length, limits.bus - 5)
  assert.throws(() => groups.add(p, [b]))
  validate(p)
})

test('send meters follow the played gain independently of the return and other feeds', () => {
  const { p, a } = chord()
  p.parts = [a]
  const lane = groups.add(p, [], 'Chamber')
  const part = groups.send(p, a, lane, { level: 0 })
  const raw = groups.send(p, a, lane, { level: 80, from: a.sources[0].id })
  const throwLevel = addMod(p, 'macro', 'Throw', { value: 0 })
  route(p, throwLevel, part, 'level', 40)
  lane.level = 0

  const player = host(p)
  player.on()
  player.run(90)
  const dry = player.info().outlets
  assert.ok(dry[raw.id][0] > 0.01)
  assert.equal(dry[part.id], undefined)
  assert.equal(player.info().outlets[raw.id], undefined)

  player.change(throwLevel, 'value', 100)
  player.run(100)
  player.info()
  player.run(60)
  const playing = player.info()
  assert.equal(playing.controls[part.id][1], 40)
  assert.ok(playing.outlets[part.id][0] > 0.005)
  assert.ok(Math.abs(playing.outlets[raw.id][0] / playing.outlets[part.id][0] - 2) < 0.001)
  assert.equal(playing.levels[lane.id].output, 0)

  player.change(raw, 'on', 0)
  player.run(20)
  player.info()
  player.run(60)
  const wet = player.info().outlets
  assert.equal(wet[raw.id], undefined)
  assert.ok(wet[part.id][0] > 0.005)
})

test('a send taps the stereo part after its own inserts and before its output group', () => {
  const { p, a } = chord()
  p.parts = [a]
  Object.assign(a.sources[0], { unison: 5, stereo: 62 })
  insert(p, a, 'drive', { drive: 12, mix: 67 })
  const dry = render(p)
  const straight = groups.add(p, [a], 'Straight')
  straight.level = 23
  const via = [12, 22, 46, 20].map((level, i) => {
    const lane = groups.add(p, [], 'Path ' + i)
    groups.send(p, a, lane, { level })
    return lane
  })
  const send = groups.feed(a, via[1])
  const dial = addMod(p, 'macro', 'Lift', { value: 50 })
  route(p, dial, send, 'level', 40)

  const mixed = render(p)
  const post = render(p, via[1])
  const alone = render(p, send)
  assert.equal(mixed.info().controls[send.id][1], 42)
  for (const ch of ['samples', 'right']) {
    assert.ok(
      difference(
        mixed[ch],
        dry[ch].map((v) => v * 1.43)
      ) < 1e-7
    )
    assert.ok(
      difference(
        post[ch],
        dry[ch].map((v) => v * 0.42)
      ) < 1e-7
    )
    assert.deepEqual(alone[ch], post[ch])
  }
  const mute = copy(p)
  groups.mixer(mute).on = 0
  assert.deepEqual(render(mute).samples, dry.samples)
  const published = copy(p)
  send.level = 18
  assert.deepEqual(changes(published, p), [{ id: send.id, key: 'level', scope: '', value: 18 }])
})

test('moving sends during a held chord follows the current level through edits and undo', () => {
  const { p, a } = chord()
  p.parts = [a]
  const x = groups.add(p, [], 'A')
  const y = groups.add(p, [], 'B')
  const run = play(p),
    reference = play(copy(p))
  const { post } = run(721)
  reference(721)
  const apply = () => post({ type: 'program', patch: p })
  const check = (length, extra) => {
    const mix = run(length)
    const dry = reference(length)
    for (const ch of ['samples', 'right']) {
      const goal = dry[ch].map((v, i) => v * (1 + extra(i)))
      assert.ok(difference(mix[ch], goal) < 1e-7)
    }
  }
  y.level = 0
  const send = groups.send(p, a, x, { level: 75 })
  apply()
  check(44, (i) => i / 192)
  groups.lanes(p).reverse()
  apply()
  check(49, (i) => (44 + i) / 192)
  const on = (value) =>
    post({ type: 'panel', changes: [{ id: send.id, key: 'on', value, scope: '' }] })
  on(0)
  check(66, (i) => (93 - i) / 192)
  on(1)
  check(227, (i) => Math.min(0.75, (27 + i) / 192))
  remove(p, send)
  apply()
  check(155, (i) => Math.max(0, 0.75 - i / 192))
})

test('dropping the last mixer mid-fade resets direct gain for the next mixer', () => {
  const { p, a } = chord()
  p.parts = [a]
  const x = groups.add(p, [a], 'Left')
  const y = groups.add(p, [], 'Right')
  const run = play(p)
  const dry = play(copy(p))
  const { post } = run(314)
  dry(314)

  const match = (length) => {
    post({ type: 'program', patch: p })
    const expected = dry(length)
    const heard = run(length)
    for (const ch of ['samples', 'right']) assert.ok(difference(heard[ch], expected[ch]) < 1e-7)
  }
  groups.assign(p, [a], y)
  match(49)
  remove(p, y)
  remove(p, x)
  match(54)
  groups.add(p, [], 'Fresh')
  match(225)
})

test('multiple sends meet before the insert and follow a part solo', () => {
  const { p, a, b } = chord()
  const dry = aligned(p)(frames)
  const lane = groups.add(p, [], 'Edge')
  const sends = [a, b].map((part) => groups.send(p, part, lane, { level: 100 }))
  const drive = { drive: 20, type: 1, mix: 100 }
  insert(p, lane, 'drive', drive)
  const pair = copy(p)
  pair.bus = []
  pair.parts.pop()
  for (const part of pair.parts) delete part.sends
  insert(pair, null, 'drive', drive)
  const together = render(pair)
  const full = render(p)
  const returnOnly = render(p, lane)
  for (const ch of ['samples', 'right']) {
    assert.deepEqual(returnOnly[ch], together[ch])
    assert.ok(difference(full[ch], sum(dry[ch], together[ch])) < 1e-7)
  }
  sends[1].on = 0
  assert.ok(render(p, sends[1]).samples.every((x) => !x))
  const single = copy(p)
  single.parts = [single.parts[0]]
  const mix = play(p)
  const solo = play(single)
  const { post } = mix(278)
  solo(278)
  post({ type: 'solo', id: a.id })
  mix(321)
  solo(321)
  assert.ok(difference(mix(1536).samples, solo(1536).samples) < 1e-7)

  // diverting a later part must preserve the one already in the solo mix.
  groups.assign(p, [b], lane)
  post({ type: 'program', patch: p, solo: a.id })
  const moved = mix(385)
  const expected = solo(385)
  for (const ch of ['samples', 'right']) assert.ok(difference(moved[ch], expected[ch]) < 1e-7)
})

test('part selections share returns and release into the uninterrupted full mix', () => {
  const { p, a, b, low } = chord()
  const lane = groups.add(p, [], 'Edge')
  for (const part of [a, b, low]) groups.send(p, part, lane, { level: 60 })
  insert(p, lane, 'drive', { drive: 20, type: 1, mix: 100 })
  const pair = copy(p)
  pair.parts = pair.parts.filter((part) => part.id !== b.id)
  const reference = play(pair)
  const full = play(p)
  const mix = play(p)
  const { post } = mix(0)
  post({ type: 'solo', id: [a.id, low.id] })
  const isolated = mix(frames)
  const expected = reference(frames)
  const original = full(frames)
  for (const ch of ['samples', 'right']) {
    assert.ok(difference(isolated[ch], expected[ch]) < 1e-7)
    assert.ok(difference(isolated[ch], original[ch]) > 1e-4)
  }

  post({ type: 'solo', id: '' })
  full(512)
  mix(512)
  const after = mix(frames)
  const through = full(frames)
  for (const ch of ['samples', 'right']) assert.deepEqual(after[ch], through[ch])
})

test('a temporary group keeps its pad visible and restores the previous solo', () => {
  const s = new Session(library.get('ghosts').open().patch)
  const drag = s.p.pads.find((d) => d.name === 'Drag')
  const snare = s.p.pads.find((d) => d.name === 'Snare')
  const layers = s.p.parts.filter((b) => b.pad === drag.id)
  const ids = layers.map((b) => b.id)

  s.solo = snare.id
  s.soloParts = ids
  assert.ok(s.inSolo(drag))
  assert.ok(layers.every((b) => s.inSolo(b)))
  assert.ok(!s.inSolo(snare))

  s.soloParts = null
  assert.equal(s.solo, snare.id)
  assert.ok(!s.inSolo(drag))

  s.soloParts = ids
  s.solo = ids[0]
  assert.equal(s.solo, ids[0])
  assert.ok(!s.inSolo(layers[1]))
})

test('soloing both layers of a pad matches the pad solo through either stroke', () => {
  const p = library.get('ghosts').open().patch
  const drag = p.pads.find((d) => d.name === 'Drag')
  const snare = p.pads.find((d) => d.name === 'Snare')
  const ids = p.parts.filter((b) => b.pad === drag.id).map((b) => b.id)
  const hear = (solo, alt) => {
    const player = host(p)
    player.post({ type: 'program', patch: p, solo, restart: true })
    for (const pad of [snare, drag]) player.on(pad.key, pad.id, 110, { pad: pad.id, alt })
    return player.render(9600)
  }
  for (const alt of [false, true]) {
    const selection = hear(ids, alt)
    assert.deepEqual(selection, hear(drag.id, alt))
    assert.ok(difference(selection[0], hear('', alt)[0]) > 1e-4)
    assert.ok(selection[0].some((sample) => sample !== 0))
  }
})

test('a source and its part can solo independently into the same return', () => {
  const { p, a, b } = chord()
  const room = groups.add(p, [], 'Room')
  const part = groups.send(p, a, room, { level: 40 })
  const source = groups.send(p, a, room, { from: a.sources[0].id, level: 75 })
  groups.send(p, b, room, { level: 70 })
  insert(p, a, 'filter', { cut: 380 })
  insert(p, room, 'drive', { drive: 20, mix: 100 })

  for (const send of [part, source]) {
    const hear = play(p)
    hear(0).post({ type: 'solo', id: send.id })
    const single = hear(frames)
    const isolated = copy(p)
    for (const layer of isolated.parts) {
      for (const wire of layer.sends ?? []) {
        if (wire.id !== send.id) wire.on = 0
      }
    }
    const expected = render(isolated, room)
    for (const ch of ['samples', 'right']) {
      assert.ok(expected[ch].some((v) => v))
      assert.ok(difference(single[ch], expected[ch]) < 1e-7)
    }
  }
})

test('a send solo stays on its pad and part until the connection is removed', () => {
  const p = build('Room', 'Drum')
  const pad = addPad(p, 'Snare', 38)
  const rim = addPad(p, 'Rim', 40)
  const skin = addPart(p, 'noise', 'Skin', pad.id)
  const wire = addPart(p, 'noise', 'Wire', pad.id)
  addPart(p, 'osc', 'Edge', rim.id)
  const send = groups.send(p, skin, groups.add(p, [], 'Room'))
  const s = new Session(p)
  s.solo = send.id
  s.edit('Rename', () => (s.byId.get(skin.id).name = 'Head'))
  assert.equal(s.solo, send.id)
  assert.ok(s.inSolo(s.byId.get(skin.id)))
  assert.ok(s.inSolo(s.byId.get(pad.id)))
  assert.ok(!s.inSolo(s.byId.get(wire.id)))
  assert.ok(!s.inSolo(s.byId.get(rim.id)))
  s.edit('Unplug', (p) => remove(p, s.byId.get(send.id)))
  assert.equal(s.solo, '')
  assert.ok(s.inSolo(s.byId.get(wire.id)))
})

test('a send and its modulation can belong to just one drum stroke', () => {
  const p = build('Throw', 'Drum')
  const pad = addPad(p, 'Snare', 38)
  const b = addPart(p, 'noise', 'Wire', pad.id, { seed: 8 })
  p.main.level = -18
  const play = (alt) => strike(p, { keys: [38], pad: pad.id, alt, frames })
  const hit = play(false)
  const ghost = play(true)
  const lane = groups.add(p, [], 'Air')
  const send = groups.send(p, b, lane, { on: 0, level: 8 })
  const amount = addMod(p, 'macro', 'Throw', { value: 50 })
  const link = route(p, amount, send, 'level', 10)
  const scope = pad.id + 'B'
  p.local[scope] = { [send.id + '.on']: 1, [send.id + '.level']: 20, [link.id + '.amount']: 50 }
  validate(p)
  assert.deepEqual(play(false), hit)
  assert.ok(ghost.some((x) => Math.abs(x) > 1e-3))
  assert.ok(
    difference(
      play(true),
      ghost.map((v) => v * 1.45)
    ) < 1e-7
  )
  const room = groups.add(p, [], 'Space')
  assert.deepEqual(groups.available(p, b), [room])
  groups.move(p, b, send, room)
  assert.deepEqual(groups.senders(p, lane), [])
  assert.equal(groups.feed(b, room), send)
  assert.equal(link.to, send.id)
  assert.ok(
    difference(
      play(true),
      ghost.map((v) => v * 1.45)
    ) < 1e-7
  )
  groups.remove(p, room)
  assert.equal(p.local[scope], undefined)
  assert.equal(p.links.length, 0)
  assert.deepEqual(play(true), ghost)
})

test('a duplicate keeps send automation while a borrowed part sheds its local destinations', () => {
  const { p, a } = chord()
  const x = groups.add(p, [], 'Room', { copies: [a] })
  const send = groups.feed(a, x)
  const mod = addMod(p, 'env')
  route(p, mod, send, 'level', 50)
  const next = paste(p, localParts(p, [a]))
  const other = groups.feed(next, x)
  assert.notEqual(send.id, other.id)
  assert.equal(p.links.at(-1).to, other.id)
  const bundle = copyParts(p, [a])
  assert.equal(bundle.parts[0].sends, undefined)
  assert.deepEqual(bundle.links, [])
  assert.deepEqual(bundle.mods, [])
  groups.assign(p, [a], x)
  assert.equal(a.sends, undefined)
  assert.deepEqual(groups.senders(p, x), [next])
  assert.equal(p.links.length, 1)
  remove(p, x)
  assert.equal(next.sends, undefined)
  assert.equal(p.links.length, 0)
  validate(p)
})

test('A return accepts one connection per part. Feedback and foreign destinations are rejected', () => {
  const { p, a } = chord()
  const x = groups.add(p, [a], 'Group')
  const y = groups.add(p, [], 'Reverb')
  const feed = groups.send(p, a, y)
  assert.equal(groups.send(p, a, y), feed)
  assert.throws(() => groups.send(p, a, x))
  validate(p)
  for (const to of [a.id, x.id, groups.mixer(p).id, 'main']) {
    const next = copy(p)
    next.parts[0].sends[0].to = to
    assert.throws(() => validate(next))
  }
  a.sends.push({ ...feed, id: 'n' + ++p.serial })
  assert.throws(() => validate(p))
})

test('a copy can join after a shared effect without sending the whole mix through it again', () => {
  const { p, a, b, low } = chord()
  const wind = groups.add(p, [a, b], 'Wind')
  insert(p, wind, 'filter', { cut: 410 })
  const drive = insert(p, null, 'drive', { drive: 25 })
  const before = render(p)
  const room = groups.addReturn(p, 'Space', [a])
  const m = groups.feed(a, room)
  m.level = 50
  const after = render(p)
  const heard = render(p, room)
  const source = render(p, m)
  const alone = copy(p)
  alone.parts.splice(1)
  alone.bus = []
  delete alone.parts[0].sends
  delete alone.parts[0].output
  const raw = render(alone)
  const matched = aligned(alone)(frames)

  for (const ch of ['samples', 'right']) {
    assert.deepEqual(
      source[ch],
      raw[ch].map((v) => v * 0.5)
    )
    assert.deepEqual(
      heard[ch],
      matched[ch].map((v) => v * 0.5)
    )
    assert.ok(difference(after[ch], sum(before[ch], heard[ch])) < 1e-7)
  }
  assert.throws(() => groups.assign(p, [low], room))
  const bad = copy(p)
  bad.parts[2].output = room.id
  assert.throws(() => validate(bad))

  const other = groups.addReturn(p, 'Air', [low])
  assert.equal(p.bus.length, 3)
  assert.deepEqual(groups.targets(p), [wind, room, other])
  remove(p, room)
  assert.equal(a.sends, undefined)
  assert.ok(groups.feed(low, other))
  remove(p, other)
  assert.deepEqual(p.bus, [groups.mixer(p), drive])
  assert.deepEqual(render(p).samples, before.samples)
})

test('successive returns stay on their own inputs as the earlier mix changes', () => {
  const { p, a, b } = chord()
  insert(p, null, 'filter', { cut: 400 })
  const base = render(p)
  const room = groups.addReturn(p, 'Space', [a])
  const one = render(p, room)
  const drive = insert(p, null, 'drive', { drive: 19 })
  const filtered = render(p)
  const snap = groups.addReturn(p, 'Snap', [b])
  const dry = render(p, groups.feed(b, snap))
  const two = render(p, snap)
  const result = render(p)
  assert.ok(difference(two.samples, one.samples) > 1e-4)
  assert.ok(difference(result.samples, sum(filtered.samples, two.samples)) < 1e-7)
  p.bus.at(-1).mix = 0
  assert.deepEqual(render(p).samples, filtered.samples)
  p.bus[1].on = 0
  drive.on = 0
  assert.deepEqual(render(p).samples, base.samples)
  p.bus.at(-1).mix = 100
  assert.deepEqual(render(p, snap).samples, dry.samples)
  const invalid = copy(p)
  invalid.bus[1].lanes[0].fx.push(invalid.bus.pop())
  assert.throws(() => validate(invalid))
})
