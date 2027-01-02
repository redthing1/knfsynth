'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { engine, library, renderNote } = require('./setup.cjs')
const { audioLinks, hitClocks, oscillators } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { exchangeFields } = require('../../src/editor/model/exchange.js')
const { ranges } = require('../../src/editor/model/ranges.js')
const {
  addPart,
  addPad,
  addMod,
  addSource,
  publish,
  route
} = require('../../src/editor/model/compose.js')
const { addWire, outputsOf, wireBetween } = require('../../src/editor/model/oscillators.js')
const { copy, lookup, read } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { play, difference } = require('./support/stereo.cjs')
const { groups } = require('../../src/editor/model/groups.js')
const { addWetReturn, roomStart, sendOptions } = require('../../src/editor/model/effect_recipes.js')
const { chain } = require('../../src/editor/model/chain.js')
const {
  sourceChoice,
  modulationChoice,
  inputChoice,
  listenRoute,
  addFilterTarget,
  sendChoice,
  exchangeChoice,
  listenAlone,
  listenFixed,
  listenSettings,
  insertOptions,
  dryBranch,
  insertChoice,
  moveToGap,
  moveChoice
} = require('../../src/editor/model/choices.js')
const { media } = require('../../src/editor/model/material.js')
const { playback } = require('../../src/host/playback.js')

const sound = (key) => new Session(library.get(key).open().patch)

test('previewing a follower plays the source pad and the part at the end of the row', () => {
  const p = build('Follow', 'Drum')
  const kick = addPad(p, 'Kick', 36)
  const bass = addPad(p, 'Bass', 39)
  addPart(p, 'osc', 'Foot', kick.id)
  const layer = addPart(p, 'osc', 'Body', bass.id)
  const row = addMod(p, 'steps', 'Notes', {
    clock: hitClocks.steps.trigger,
    threshold: 5,
    slots: 2,
    offset1: 50
  })
  const tuning = route(p, row, layer.amp, 'pitch', 12)
  const s = new Session(p)
  const original = copy(s.p)
  const make = modulationChoice(s, 'follower', row.id, 'level', undefined, kick)
  const trial = make.hear()
  assert.deepEqual(s.p, original)
  const notes = ranges.preview(trial, 65, 96, false)
  assert.deepEqual(
    notes.map((n) => n.pad),
    [kick.id, bass.id]
  )
  const audio = engine(48000)
  audio.message({ type: 'program', patch: trial.patch, restart: true })
  for (const n of notes) audio.message({ type: 'on', id: n.pad, ...n, whenIdle: true })
  for (let i = 0; i < 20; i++) audio.render(new Float32Array(128), new Float32Array(128))
  assert.equal(audio.info().x[row.id], 0.5)
  const link = make.commit()
  assert.deepEqual(s.p, trial.patch)
  assert.equal(s.byId.get(link.from).listen, kick.id)
  const hear = () => ranges.preview(listenRoute(s, tuning), 65, 96, false).map((n) => n.pad)
  assert.deepEqual(hear(), [kick.id, bass.id])
  s.update(s.byId.get(row.id), 'clock', hitClocks.steps.value)
  assert.deepEqual(hear(), [bass.id])
  s.undo()
  s.undo()
  assert.deepEqual(s.p, original)
})

test('a proposed detector shares a playable key where possible and respects a split', () => {
  const p = build('Split')
  const low = addPart(p)
  const high = addPart(p)
  low.keyHigh = 51
  high.keyLow = 70
  const follower = addMod(p, 'follower', 'Low', { listen: high.id })
  route(p, follower, high.sources[0], 'level', 30)
  const s = new Session(p)
  const hear = () => {
    const trial = inputChoice(s, follower, low.id).hear()
    return ranges.preview(trial, 56, 90, false).map((n) => n.key)
  }
  assert.deepEqual(hear(), [51, 70])
  s.update(s.byId.get(low.id), 'keyHigh', 78)
  assert.deepEqual(hear(), [70])
  assert.equal(s.byId.get(follower.id).listen, high.id)
})

test('a new send previews either its return or the mix and commits exactly that path', () => {
  const s = sound('init')
  const b = s.p.parts[0]
  const before = copy(s.p)
  const add = sendChoice(s, [b], {}, { effect: 'echo' })
  const full = add.hear()
  const wet = add.hear(true)
  assert.deepEqual(s.p, before)
  assert.deepEqual(wet.patch, full.patch)
  assert.equal(full.monitor, undefined)

  const send = add.commit()
  assert.deepEqual(s.p, full.patch)
  assert.equal(wet.monitor, send.to)
  const lane = groups.targets(s.p).find((lane) => lane.id === send.to)
  assert.equal(lane.fx[0].mix, 100)
  const current = sendChoice(s, [b], {}, { lane })
  assert.equal(current.current, true)
  assert.equal(current.commit(), send)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('send a snare to Spring in one edit, with no duplicate dry hit', () => {
  const s = sound('metro')
  const b = s.p.parts.find((b) => b.name === 'Snare')
  const start = copy(s.p)
  const spring = () => sendOptions(s.p).find((o) => o.processor?.name === 'Spring')
  const effect = spring()
  const add = sendChoice(s, [b], {}, { effect })
  const trial = add.hear(true)
  const send = add.commit()
  const lane = lookup(s.p, send.to)
  assert.deepEqual(s.p, trial.patch)
  assert.equal(trial.monitor, lane.id)
  assert.equal(lane.fx[0].mix, 100)
  assert.equal(lane.fx[0].fx[0].kind, 'phaser')
  assert.ok(effect.processor.mix < 100)
  assert.equal(s.p.parts.filter((part) => groups.feed(part, lane)).length, 1)
  assert.doesNotThrow(() => media.pack(s.p))
  s.undo()
  assert.deepEqual(s.p, start)
  while (groups.returnSlots(s.p) > 2) groups.addReturn(s.p, 'Aux')
  assert.equal(spring(), undefined)
  assert.ok(sendOptions(s.p).some((o) => o.processor?.name === 'Plate'))
})

test('changing either end keeps one send with both strokes and its modulation', () => {
  const s = sound('kit')
  const b = s.p.parts.find((b) => b.name === 'Wires')
  s.select(b.pad, 'B')
  const lane = addWetReturn(s.p, 'room', 'Hall')
  const wire = groups.send(s.p, b, lane, { level: 18, on: 0 })
  const from = b.sources[0].id
  const link = route(s.p, 'velocity', wire, 'level', 12)
  s.p.local[s.local] = { ...s.p.local[s.local], [wire.id + '.level']: 51, [wire.id + '.on']: 1 }
  s.index()
  const start = copy(s.p)

  const move = sendChoice(s, [b], { from }, { lane, moving: wire })
  const trial = move.hear(true)
  assert.equal(trial.monitor, lane.id)
  assert.deepEqual(start, s.p)
  assert.equal(move.commit(), wire)
  assert.deepEqual(trial.patch, s.p)
  assert.equal(s.val(wire, 'level'), 51)
  assert.equal(groups.feed(b, lane), undefined)
  assert.equal(groups.feed(b, lane, { from }), wire)
  assert.equal(sendChoice(s, [b], { from }, { lane, moving: wire }).current, true)

  const delay = sendChoice(s, [b], wire, { effect: 'echo', moving: wire })
  const heard = delay.hear()
  assert.equal(delay.commit(), wire)
  assert.deepEqual(s.p, heard.patch)
  assert.notEqual(wire.to, lane.id)
  assert.equal(wire.from, from)
  assert.equal(link.to, wire.id)
  assert.equal(s.val(wire, 'on'), 1)
  s.select(b.pad, 'A')
  assert.equal(s.val(wire, 'on'), 0)
  assert.equal(s.val(wire, 'level'), 18)
  s.undo()
  assert.deepEqual(s.p, trial.patch)
  s.undo()
  assert.deepEqual(s.p, start)
})

test('Return can hear an inactive wire without writing through or opening the mix', () => {
  const s = sound('init')
  const b = s.p.parts[0]
  const lane = addWetReturn(s.p, 'room', 'Space')
  const wire = groups.send(s.p, b, lane, { level: 39, on: 0 })
  const check = () => {
    const choice = sendChoice(s, [b], {}, { lane })
    const probe = choice.hear(true)
    const send = probe.parts[0].sends[0]
    assert.equal(send.on, 1)
    assert.equal(send.level, choice.listenLevel)
    assert.deepEqual(choice.hear().patch, s.p)
    assert.equal(choice.commit(), wire)
    assert.equal(wire.on, 0)
    return send.level
  }
  assert.equal(check(), 39)
  wire.level = 0
  assert.ok(check() > 0)
  assert.equal(wire.level, 0)
  route(s.p, 'velocity', wire, 'level', 30)
  assert.equal(check(), 0)
  assert.equal(s.hasHistory, false)
})

test('moving a send rejects a duplicate and leaves the other copy alone', () => {
  const s = sound('init')
  const b = s.p.parts[0]
  const lane = addWetReturn(s.p, 'echo', 'Space')
  const moving = groups.send(s.p, b, lane)
  const source = { from: b.sources[0].id }
  const second = groups.send(s.p, b, lane, source)
  const start = copy(s.p)
  assert.ok(!groups.accepts(b, lane, source, moving))
  assert.ok(groups.accepts(b, lane, source, second))
  const clash = sendChoice(s, [b], source, { lane, moving })
  assert.throws(() => clash.hear(), /unused/)
  assert.throws(() => clash.commit(), /unused/)
  assert.deepEqual(s.p, start)
})

test('a source send can audition and join a return on just the alternate stroke', () => {
  const s = sound('kit')
  const b = s.p.parts.find((b) => b.name === 'Wires')
  const to = addWetReturn(s.p, 'room', 'Room')
  s.select(b.pad, 'B')
  const start = copy(s.p)
  const from = b.sources[0].id
  const add = sendChoice(s, [b], { from }, { lane: to })
  const trial = add.hear(true)
  assert.equal(trial.scope, 'B')
  assert.equal(trial.pad.id, b.pad)
  assert.equal(trial.monitor, to.id)
  assert.deepEqual(s.p, start)
  const wire = add.commit()
  assert.equal(wire.from, from)
  assert.deepEqual(s.p, trial.patch)
  assert.equal(s.val(wire, 'on'), 1)
  s.select(b.pad, 'A')
  assert.equal(s.val(wire, 'on'), 0)
  s.undo()
  assert.deepEqual(s.p, start)
})

test('Spring disperses the first echo and keeps the two repeat effects editable', () => {
  const s = sound('init')
  const spring = (slots) => insertOptions(null, slots).find((o) => o.processor?.name === 'Spring')
  assert.equal(spring(2), undefined)
  const choice = insertChoice(s, null, spring(3))
  const trial = choice.hear().patch
  const delay = choice.commit()
  assert.deepEqual(s.p, trial)
  assert.equal(delay.kind, 'echo')
  assert.equal(delay.tapAfter, 1)
  assert.deepEqual(
    delay.fx.map((m) => m.kind),
    ['phaser', 'diffuser']
  )
  const first = () => play(s.p, delay, 'end')(3600).samples
  const sweep = first()
  s.update(delay.fx[0], 'on', 0)
  assert.ok(difference(sweep, first()) > 0.01)
  s.undo()
  assert.deepEqual(sweep, first())
})

test('Room starts with audible early reflections on an insert and a send', () => {
  const s = sound('init')
  const room = insertChoice(s, null, 'room').commit()
  const wet = addWetReturn(s.p, 'room').fx[0]
  assert.equal(wet.mix, 100)
  for (const [key, value] of Object.entries(roomStart)) {
    assert.equal(room[key], value)
    assert.equal(wet[key], value)
  }
  for (const name of ['early', 'late']) {
    const audio = play(s.p, room, name)(9000)
    assert.ok(audio.samples.some((x) => Math.abs(x) > 0.001))
  }
})

test('Plate fits in one slot and opens straight onto the late field of a Room', () => {
  const s = sound('init')
  const plate = insertOptions(null, 1).find((o) => o.processor?.name === 'Plate')
  const room = insertChoice(s, null, plate).commit()
  assert.equal(room.kind, 'room')
  assert.deepEqual(room.fx, [])
  assert.equal(room.balance, 100)
  assert.equal(room.time, 0)
  assert.ok(room.bassTime < 1)
})

test('Shimmer auditions, edits and undoes as a Room with one processor in its tail', () => {
  const s = sound('init')
  const start = copy(s.p)
  const find = (owner, slots) =>
    insertOptions(owner, slots).find((o) => o.processor?.name === 'Shimmer')
  assert.equal(find(s.group[0], 3), undefined)
  assert.equal(find(null, 1), undefined)
  const preset = find(null, 2)
  const add = insertChoice(s, null, preset)
  const heard = add.hear().patch
  assert.deepEqual(s.p, start)
  const room = add.commit()
  assert.deepEqual(s.p, heard)
  assert.equal(room.kind, 'room')
  assert.equal(room.fx[0].kind, 'transpose')
  s.update(room.fx[0], 'tune', -7)
  assert.equal(room.fx[0].tune, -7)
  assert.equal(preset.processor.fx[0].tune, 12)
  s.undo()
  s.undo()
  assert.deepEqual(s.p, start)
})

test('Flange sweeps across a fixed head and nulls when the two heads coincide', () => {
  const s = sound('init')
  const find = (slots) => insertOptions(null, slots).find((o) => o.processor?.name === 'Flange')
  assert.equal(find(4), undefined)
  const choice = insertChoice(s, null, find(5))
  const trial = choice.hear().patch
  const pair = choice.commit()
  assert.deepEqual(s.p, trial)
  const [a, b] = pair.lanes
  const fixed = a.fx[0]
  const sweep = b.fx[0]
  assert.equal(fixed.depth, 0)
  assert.equal(sweep.time + sweep.depth, fixed.time)
  pair.mix = 100
  const hear = () => play(s.p)(24000).samples
  const moving = hear()
  Object.assign(sweep, { time: fixed.time, depth: 0 })
  const cancelled = hear()
  assert.ok(cancelled.every((x) => x === 0))
  assert.ok(difference(moving, cancelled) > 0.01)
  b.invert = 0
  assert.ok(difference(hear(), cancelled) > 0.01)
})

test('each offered input opens at the same tuning and survives one edit and a round trip', () => {
  for (const kind of oscillators) {
    for (const [mode, link] of audioLinks.entries()) {
      const s = sound('init')
      const restore = copy(s.p)
      const part = s.group[0]
      const target = part.sources[0]
      const choice = sourceChoice(s, part, kind, { target, mode })
      const trial = choice.hear()
      assert.deepEqual(s.p, restore)
      assert.equal(s.state.past.length, 0)
      const source = choice.commit()
      const wire = wireBetween(part, source, target)
      assert.deepEqual(outputsOf(part, source), [target])
      assert.equal(source.level, 0)
      assert.equal(wire.link, mode)
      assert.equal(source.pitch, 0)
      assert.equal(source.ratio, link.clock ? 0.5 : 2)
      assert.deepEqual(trial.patch, s.p)
      assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)
      s.undo()
      assert.deepEqual(s.p, restore)
      s.undo(true)
      assert.deepEqual(s.p, trial.patch)
    }
  }
})

test('an input keeps the amount heard before accepting it, including a silent starting point', () => {
  for (const [mode] of audioLinks.entries()) {
    const s = sound('init')
    const before = copy(s.p)
    const part = s.group[0]
    const target = part.sources[0]
    const choose = (depth) => sourceChoice(s, part, 'osc', { target, mode, depth })
    const silent = choose(0).hear().patch
    assert.equal(silent.parts[0].wires[0].depth, 0)
    const edit = choose(7.25)
    const preview = edit.hear().patch
    assert.deepEqual(s.p, before)
    const driver = edit.commit()
    assert.equal(wireBetween(part, driver, target).depth, 7.25)
    assert.deepEqual(s.p, preview)
    s.undo()
    assert.deepEqual(s.p, before)
  }
})

test('adding a cutoff target from a pad previews one new filter on the selected stroke', () => {
  const s = sound('kit')
  const part = s.p.parts.find((b) => b.name === 'Wires')
  s.select(part.pad, 'B')
  const source = part.sources[0]
  const hit = (p, alt) => renderNote(p, { pad: part.pad, keys: [48], frames: 4096, alt })
  const before = copy(s.p)
  const choice = addFilterTarget(s, source)
  const { patch } = choice.hear()
  assert.deepEqual(s.p, before)
  assert.deepEqual(hit(patch, false), hit(before, false))
  assert.notDeepEqual(hit(patch, true), hit(before, true))
  const fx = choice.commit()
  assert.equal(fx.driver, source.id)
  assert.equal(fx.fm, 12)
  assert.deepEqual(s.p, patch)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('auditioning a kit source uses just the selected stroke in the existing part', () => {
  const s = sound('kit')
  const part = s.p.parts.find((b) => b.name === 'Wires')
  s.select(part.pad, 'B')
  const choice = sourceChoice(s, part, 'noise')
  const hit = (p, alt) => renderNote(p, { pad: part.pad, keys: [48], frames: 4096, alt })
  const before = [hit(s.p, false), hit(s.p, true)]
  const { patch, pad, parts, scope } = choice.hear()
  assert.equal(scope, 'B')
  assert.equal(pad.id, part.pad)
  assert.equal(parts[0].id, part.id)
  assert.deepEqual(hit(patch, false), before[0])
  assert.notDeepEqual(hit(patch, true), before[1])
  choice.commit()
  assert.deepEqual(s.p, patch)
})

test('a source audition can change during a held note without resetting it or its rhythm', async () => {
  const s = sound('lilt')
  const part = s.group[0]
  const player = engine(48000)
  const audio = playback({ started: true }, {})
  audio.attach(player.message)
  audio.program(s.p, '', { restart: true })
  await audio.hit({ key: 53, v: 117, id: 'held' })
  const block = () => {
    const a = new Float32Array(1536)
    player.render(a, new Float32Array(1536))
    assert.ok(a.some((x) => Math.abs(x) > 1e-4))
    return player.info()
  }
  const first = block()
  for (const [index, kind] of ['table', 'pulse', null].entries()) {
    const change = kind && sourceChoice(s, part, kind, { target: part.sources[0], mode: 1 })
    audio.audition(change?.hear().patch ?? null)
    const tick = block()
    assert.equal(tick.count, 1)
    assert.ok(Math.abs(tick.age - first.age - 32 * (index + 1)) < 1e-6)
    assert.ok(tick.beats > first.beats)
  }
  audio.off('held', true)
  block()
  assert.deepEqual(s.p, s.initial[0])
})

test('auditioning values borrows the held voice and only sends the changes needed to return', async () => {
  const s = sound('inlay')
  const fingers = s.p.mods.find((m) => m.kind === 'variation')
  const player = engine(48000)
  const audio = playback({ started: true }, {})
  const sent = []
  audio.attach((m) => {
    if (m.type === 'program' || m.type === 'panel') sent.push(m)
    player.message(m)
  })
  audio.program(s.p)
  await audio.hit({ key: 52, v: 104, id: 'held' })
  const read = () => {
    player.render(new Float32Array(480), new Float32Array(480))
    const info = player.info()
    assert.equal(info.count, 1)
    return info.x[fingers.id]
  }
  const original = read()
  const age = player.info().age
  for (const value of [50, -50]) {
    const next = listenSettings(s, fingers, { offset1: value })
    audio.audition(next.patch)
    assert.equal(read(), value / 100)
  }
  audio.audition(null)
  assert.equal(read(), original)
  assert.ok(Math.abs(player.info().age - age - 30) < 1e-6)
  assert.deepEqual(
    sent.map((m) => m.type),
    ['program', 'panel', 'panel', 'panel']
  )
  assert.deepEqual(
    sent.at(-1).changes.map((c) => c.value),
    [fingers.offset1]
  )
})

async function heldFilter(s) {
  const player = engine(48000)
  const audio = playback({ started: true }, {})
  const sent = []
  audio.attach((message) => {
    sent.push(message)
    player.message(message)
  })
  audio.program(s.p, s.solo, { restart: true })
  audio.listen(s.monitor)
  await audio.hit({ id: 'held', key: 53, v: 110 })
  sent.length = 0

  let age
  function checkNote() {
    const left = new Float32Array(768)
    player.render(left, new Float32Array(left.length))
    assert.ok(left.some((x) => Math.abs(x) > 1e-5))
    const tick = player.info()
    assert.equal(tick.count, 1)
    if (age != null) assert.ok(Math.abs(tick.age - age - 16) < 1e-6)
    age = tick.age
  }
  checkNote()
  return { audio, sent, checkNote }
}

test('a value comparison preserves the selected wave, including the isolated cycle', () => {
  const s = sound('rill')
  const source = s.group[0].sources[0]
  const cycle = source.cycles.rows[0].frames[0].samples
  const audio = playback({ started: true }, {})
  const sent = []
  audio.attach((m) => sent.push(m))
  audio.program(s.p)
  s.setMonitor(source.id, 'harmonics')
  audio.listen(s.monitor, s.band, s.monitorIndex, cycle)
  sent.length = 0

  const settings = { warp: 20 }
  const preview = listenSettings(s, source, settings)
  audio.audition(preview.patch, preview)
  audio.audition(null)
  assert.deepEqual(
    sent.map((m) => m.type),
    ['panel', 'panel']
  )

  const whole = listenAlone(s, source, settings)
  audio.audition(whole.patch, whole)
  audio.audition(null)
  const taps = sent.filter((m) => m.type === 'listen')
  assert.deepEqual(
    taps.map((m) => m.band),
    ['', 'harmonics']
  )
  assert.equal(taps[1].cycle, cycle)
})

test('hearing a stage at minimum lifts only that control and its movement', () => {
  const s = sound('stave')
  const filter = s.group[0].fx[0]
  const probe = listenFixed(s, filter, { cells: 0 })
  const trial = lookup(probe.patch, filter.id)
  assert.equal(trial.cells, 0)
  assert.equal(trial.push, filter.push)

  const active = (p, key) => p.links.filter((l) => l.on && l.to === filter.id && l.key === key)
  assert.ok(active(s.p, 'cells').length)
  assert.equal(active(probe.patch, 'cells').length, 0)
  assert.deepEqual(active(probe.patch, 'push'), active(s.p, 'push'))
  assert.deepEqual(s.p, s.initial[0])
})

test('comparing a trim moves the tap without reloading or striking another note', async () => {
  const s = sound('lilt')
  const part = s.group[0]
  const filter = part.fx[0]
  s.monitor = part.id
  const { audio, sent, checkNote } = await heldFilter(s)
  for (const band of ['', 'input', '']) {
    const choice = listenSettings(s, filter, { trim: filter.trim + 2 })
    audio.audition(choice.patch, { monitor: filter.id, band })
    checkNote()
  }
  audio.audition(null)
  checkNote()
  assert.deepEqual(
    sent.map((m) => (m.type === 'listen' ? [m.id, m.band] : [m.type, m.changes?.[0]?.value])),
    [
      ['panel', filter.trim + 2],
      [filter.id, ''],
      [filter.id, 'input'],
      [filter.id, ''],
      ['panel', filter.trim],
      [part.id, '']
    ]
  )
})

test('Comparing models follows the solo and monitor through a held note', async () => {
  const s = sound('lilt')
  const part = s.group[0]
  const filter = part.fx[0]
  s.solo = part.id
  s.monitor = filter.id
  const { audio, sent, checkNote } = await heldFilter(s)
  for (const kind of ['transistor', 'junction', null]) {
    const candidate = kind && exchangeChoice(s, filter, kind).hear()
    if (candidate) audio.audition(candidate.patch, candidate)
    else audio.audition(null)
    checkNote()
    assert.equal(sent.at(-2).solo, part.id)
    assert.equal(sent.at(-1).id, filter.id)
  }
  audio.off('held', true)
  assert.deepEqual(s.p, s.initial[0])
})

test('a model comparison accounts for the routes and settings that survive the edit', () => {
  const s = sound('turn')
  const part = s.group[0]
  const source = part.sources[0]
  const filter = part.fx[0]
  const before = copy(s.p)
  const away = exchangeChoice(s, source, 'table')
  const fields = exchangeFields(s.p, source, away)
  assert.deepEqual(
    away.kept.map((l) => l.key),
    ['pitch', 'cents']
  )
  assert.equal(away.parked.length, 6)
  assert.ok(fields.save.includes('density') && fields.save.includes('bite'))
  assert.ok(fields.keep.includes('level'))
  assert.equal(fields.save.filter((k) => k === 'density').length, 1)

  const other = exchangeChoice(s, filter, 'ladder')
  assert.equal(other.kept.filter((l) => l.key === 'cut').length, 4)
  assert.deepEqual(exchangeFields(s.p, filter, other).save, ['type'])
  const trial = away.hear()
  assert.deepEqual(s.p, before)
  away.commit()
  assert.deepEqual(s.p, trial.patch)

  const back = exchangeChoice(s, source, 'pulse')
  assert.deepEqual(exchangeFields(s.p, source, back).restore, fields.save)
  back.commit()
  for (const key of fields.save) assert.equal(source[key], before.parts[0].sources[0][key])
  for (const route of away.parked) assert.deepEqual(s.byId.get(route.id), route)
  s.undo()
  assert.deepEqual(s.p, trial.patch)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('one exchange reports only the connections that it would park', () => {
  const s = sound('lilt')
  const part = s.group[0]
  const carrier = part.sources[0]
  const driver = sourceChoice(s, part, 'table', { target: carrier, mode: 1 }).commit()
  const wire = wireBetween(part, driver, carrier)
  const before = copy(s.p)
  const change = exchangeChoice(s, carrier, 'noise')
  assert.equal(change.parked.length, 2)
  const edges = [{ wire, from: driver, to: carrier }]
  assert.deepEqual(change.wires, edges)
  assert.deepEqual(exchangeChoice(s, driver, 'noise').wires, edges)
  const candidate = change.hear().patch
  assert.deepEqual(s.p, before)
  change.commit()
  assert.deepEqual(outputsOf(part, driver), [])
  assert.equal(wireBetween(part, driver, carrier), wire)
  assert.deepEqual(candidate, s.p)

  const back = exchangeChoice(s, carrier, 'osc')
  assert.deepEqual(back.parked, [])
  const trial = back.hear().patch
  back.commit()
  assert.deepEqual(s.p, trial)
  assert.deepEqual(outputsOf(part, driver), [carrier])
  assert.equal(carrier.name, 'Wire')
  assert.equal(s.p.links.length, before.links.length)
  assert.equal(exchangeChoice(s, carrier, 'table').parked.length, 1)
  s.undo()
  assert.deepEqual(s.p, candidate)
})

test('the exchange shows what returns on a related model and which host slots clear', () => {
  const { p } = sound('init')
  const part = p.parts[0]
  const main = part.sources[0]
  const mid = addSource(p, part, 'table', { follows: main.id })
  const low = addSource(p, part, 'osc', { follows: mid.id })
  const inWire = addWire(p, part, main, mid)
  const outWire = addWire(p, part, mid, low)
  const drift = route(p, 'velocity', mid, 'detune', 7)
  const seek = route(p, 'pressure', mid, 'seek', 10)
  publish(p, mid, 1, 'ratio')
  publish(p, mid, 2, 'seek')
  publish(p, drift, 3, 'on')
  const session = new Session(p)
  const node = session.byId.get(mid.id)
  const change = (kind) => exchangeChoice(session, node, kind)

  assert.deepEqual(
    change('pulse').released.map((r) => r.slot),
    [2]
  )
  const away = change('noise')
  assert.deepEqual(
    away.released.map((r) => r.slot),
    [1, 2, 3]
  )
  away.commit()
  assert.equal(session.p.automation, undefined)

  const before = copy(session.p)
  const pulse = change('pulse')
  const back = pulse.restored
  assert.deepEqual(back.routes, [drift])
  assert.deepEqual(
    back.wires.map((edge) => edge.wire),
    [inWire, outWire]
  )
  assert.equal(back.node.follows, main.id)
  assert.deepEqual(
    back.followers.map((o) => o.id),
    [low.id]
  )
  assert.deepEqual(session.p, before)
  const heard = pulse.hear().patch
  pulse.commit()
  assert.deepEqual(session.p, heard)
  assert.equal(node.follows, main.id)
  assert.equal(session.byId.get(low.id).follows, node.id)
  assert.ok(session.byId.has(drift.id))
  assert.deepEqual(change('table').restored.routes, [seek])
  assert.equal(session.p.automation, undefined)
})

test('previews and commits keep shared effects on the bus and cutoff motion on a filter', () => {
  const s = sound('lilt')
  const part = s.group[0]
  const filter = part.fx[0]
  const cutoff = s.p.links.filter((l) => l.to === filter.id)
  const svf = exchangeChoice(s, filter, 'filter')
  assert.deepEqual(svf.parked, [])
  const heard = svf.hear()
  svf.commit()
  assert.deepEqual(s.p, heard.patch)
  assert.deepEqual(
    s.p.links.filter((l) => l.to === filter.id),
    cutoff
  )
  const swap = exchangeChoice(s, s.p.bus[0], 'chorus')
  const bus = swap.hear()
  assert.equal(bus.parts[0].id, part.id)
  swap.commit()
  assert.deepEqual(s.p, bus.patch)
  assert.equal(s.p.bus[0].kind, 'chorus')
})

test('audition borrows the project or held keys and can start a note during a release', () => {
  const s = sound('lilt')
  const player = engine(48000)
  const send = player.message
  const project = (playing) => send({ type: 'transport', bpm: 101, beat: 22, playing })
  const listen = { type: 'on', id: 'listen', whenIdle: true, key: 52, v: 99 }
  const samples = new Float32Array(128)
  const tick = () => {
    player.render(samples, new Float32Array(samples.length))
    return player.info()
  }

  send({ type: 'program', patch: s.p, restart: true })
  project(true)
  send(listen)
  assert.equal(tick().count, 0)
  assert.ok(samples.every((x) => x === 0))
  send({ type: 'off', id: 'listen', cut: true })

  project(false)
  send({ type: 'on', id: 'player', key: 55, v: 110 })
  tick()
  send(listen)
  const borrowed = tick()
  assert.equal(borrowed.count, 1)
  assert.equal(borrowed.key, 55)
  send({ type: 'off', id: 'listen', cut: true })

  send({ type: 'off', id: 'player' })
  assert.equal(tick().count, 1)
  send(listen)
  const started = tick()
  assert.equal(started.count, 2)
  assert.equal(started.key, 52)
})

test('transport and pattern starts retire idle previews before the first event', () => {
  const patch = sound('init').p
  patch.seq.events = []
  const start = { type: 'transport', bpm: 120, beat: 0, playing: true }
  for (const command of [start, { type: 'loop', play: true }]) {
    const player = engine(48000)
    const hit = { type: 'on', id: 'test', key: 48, v: 102, whenIdle: true }
    const tick = () => {
      player.render(new Float32Array(1536), new Float32Array(1536))
      return player.info().count
    }
    player.message({ type: 'program', patch, restart: true })
    player.message(hit)
    assert.equal(tick(), 1)
    player.message(command)
    assert.equal(tick(), 0)
    player.message(hit)
    assert.equal(tick(), 0)
  }
})

test('a silent branch is audible before its fader without touching the running mix', async () => {
  const s = sound('init')
  const part = s.group[0]
  const branch = insertChoice(s, part, 'parallel').commit().lanes[1]
  branch.level = 0
  const subpath = insertChoice(s, branch, 'parallel').commit().lanes[0]
  const prior = copy(s.p)
  const filter = insertChoice(s, subpath, 'ladder')
  const { patch, monitor } = filter.hear()
  assert.equal(monitor, branch.id)
  assert.deepEqual(s.p, prior)
  assert.deepEqual(play(patch)().samples, play(prior)().samples)

  const player = engine(48000)
  const audio = playback({ started: true }, {})
  audio.attach(player.message)
  audio.program(s.p, '', { restart: true })
  audio.listen(part.id)
  audio.audition(patch, { monitor })
  await audio.hit({ key: 48, v: 109, id: 'hit' })
  const samples = new Float32Array(4096)
  player.render(samples, new Float32Array(samples.length))
  const expected = play(patch, branch)(samples.length).samples
  assert.ok(expected.some((x) => Math.abs(x) > 0.001))
  assert.ok(difference(samples, expected) < 1e-5)
  assert.ok(difference(samples, play(prior)(samples.length).samples) > 0.001)

  audio.audition(null)
  const node = filter.commit()
  assert.deepEqual(s.p, patch)
  assert.equal(subpath.fx.at(-1), node)
  assert.equal(branch.level, 0)
  assert.equal(exchangeChoice(s, node, 'body').hear().monitor, branch.id)
  s.undo()
  assert.deepEqual(s.p, prior)
})

test('headphones stay on the edited path while auditioning inserts', () => {
  const s = sound('init')
  const outer = insertChoice(s, s.group[0], 'parallel').commit().lanes[0]
  const [left, right] = insertChoice(s, outer, 'parallel').commit().lanes
  const trial = (lane) => insertChoice(s, lane, 'ladder').hear().monitor

  s.monitor = left.id
  assert.equal(trial(left), left.id)
  assert.equal(trial(right), undefined)
  assert.equal(trial(outer), undefined)

  s.monitor = outer.id
  assert.equal(trial(left), outer.id)
  left.level = 0
  assert.equal(trial(left), left.id)
  assert.equal(s.monitor, outer.id)
})

test('audition follows the innermost silent return through a bypassed mixer', () => {
  const s = sound('init')
  const main = insertChoice(s, s.group[0], 'parallel').commit()
  const outer = main.lanes[0]
  const split = insertChoice(s, outer, 'parallel').commit()
  const inner = split.lanes[0]
  const trial = () => insertChoice(s, inner, 'ladder').hear()
  assert.equal(trial().monitor, undefined)
  const wet = play(trial().patch, inner)(4096).samples
  const dry = play(s.p, inner)(4096).samples
  assert.ok(difference(wet, dry) > 0.001)

  main.on = 0
  assert.equal(trial().monitor, outer.id)
  for (const [control, key] of [
    [inner, 'on'],
    [inner, 'level'],
    [split, 'on'],
    [split, 'mix']
  ]) {
    const saved = control[key]
    control[key] = 0
    const prior = copy(s.p)
    const { patch, monitor } = trial()
    assert.equal(monitor, inner.id)
    assert.deepEqual(s.p, prior)
    assert.deepEqual(play(patch, inner)(4096).samples, wet)
    control[key] = saved
  }
})

test('a group previews a pad feeding the insert, including a send through a nested path', () => {
  const s = sound('kit')
  const arm = s.p.parts.find((b) => b.pad !== s.pad)
  const output = groups.add(s.p, [], 'Air', { copies: [arm] })
  const branch = insertChoice(s, output, 'parallel').commit().lanes[0]
  const load = insertChoice(s, branch, 'chorus')
  const { patch, pad, parts, monitor } = load.hear()
  assert.notEqual(pad.id, s.pad)
  assert.equal(pad.id, arm.pad)
  assert.deepEqual(
    parts.map((b) => b.id),
    [arm.id]
  )
  assert.equal(monitor, undefined)
  const chorus = load.commit()
  assert.deepEqual(s.p, patch)
  assert.equal(exchangeChoice(s, chorus, 'room').hear().pad.id, arm.pad)
})

test('isolated listening parks conflicting assignments without changing either stroke', () => {
  const s = sound('kit')
  const part = s.p.parts.find((b) => b.name === 'Wires')
  s.select(part.pad, 'B')
  const fx = insertChoice(s, part, 'drive').commit()
  const mix = route(s.p, 'velocity', fx, 'mix', -20)
  const colour = route(s.p, 'pressure', fx, 'tilt', 8)
  s.update(fx, 'mix', 42)
  s.update(fx, 'on', 0)
  const before = copy(s.p)

  const change = listenSettings(s, fx, { type: 2 })
  const heard = lookup(change.patch, fx.id)
  assert.equal(read(change.patch, heard, 'type', s.local), 2)
  assert.equal(heard.type, fx.type)
  assert.equal(lookup(change.patch, mix.id).on, 1)

  const trial = listenAlone(s, fx, { mix: 100 })
  assert.equal(trial.scope, 'B')
  assert.equal(trial.pad.id, part.pad)
  assert.equal(trial.monitor, fx.id)
  const next = lookup(trial.patch, fx.id)
  assert.equal(read(trial.patch, next, 'on', s.local), 1)
  assert.equal(read(trial.patch, next, 'mix', s.local), 100)
  assert.equal(lookup(trial.patch, mix.id).on, 0)
  assert.equal(lookup(trial.patch, colour.id).on, 1)
  assert.deepEqual(s.p, before)
})

test('inserting on one drum stroke affects only its sound and matches the audition', () => {
  const s = sound('kit')
  const arm = s.p.parts.find((b) => b.name === 'Wires')
  s.select(arm.pad, 'B')
  const play = (p, alt) => renderNote(p, { keys: [s.padData.key], pad: arm.pad, alt, frames: 4800 })
  const resonator = insertChoice(s, arm, 'body')
  const { patch, scope } = resonator.hear()
  assert.equal(scope, 'B')
  assert.deepEqual(play(patch, false), play(s.p, false))
  assert.notDeepEqual(play(patch, true), play(s.p, true))
  resonator.commit()
  assert.deepEqual(patch, s.p)
})

test('A fresh split stays at unity. Branch and join additions are audible in their exact position', () => {
  const s = sound('init')
  const part = s.group[0]
  const dry = play(s.p)(2600).samples
  const split = insertChoice(s, part, 'parallel').commit()
  assert.deepEqual(
    split.lanes.map((l) => l.level),
    [50, 50]
  )
  assert.equal(difference(play(s.p)(2600).samples, dry), 0)
  const tail = insertChoice(s, part, 'drive').commit()
  const branch = insertChoice(s, split, 'filter')
  const trial = branch.hear()
  const voice = branch.commit()
  assert.deepEqual(s.p, trial.patch)
  assert.equal(split.lanes[2].fx[0], voice)
  assert.ok(split.lanes[2].level > 0)
  assert.ok(difference(dry, play(s.p)(2600).samples) > 1e-4)
  const after = insertChoice(s, part, 'ladder', { index: 2 }).commit()
  const before = insertChoice(s, part, 'filter', { index: 1 }).commit()
  assert.deepEqual(part.fx, [before, split, after, tail])
  s.undo()
  assert.deepEqual(
    s.group[0].fx.map((m) => m.id),
    [split.id, after.id, tail.id]
  )
})

test('a new path auditions and keeps its own share of the divided signal', () => {
  const s = sound('init')
  const split = insertChoice(s, s.group[0], 'parallel').commit()
  chain.divide(s.p, split, 2)
  const levels = split.lanes.map((l) => l.level)
  const port = s.param(split.lanes[1], 'input')
  assert.equal(port.format(), 'Body')
  const hit = insertChoice(s, split, 'drive', { input: 1 })
  const preview = hit.hear().patch
  assert.equal(split.lanes.length, 2)
  hit.commit()
  assert.deepEqual(s.p, preview)
  const tail = dryBranch(s, { owner: split, input: 2 })
  const dry = tail.hear().patch
  tail.commit()
  assert.deepEqual(s.p, dry)
  assert.deepEqual(
    split.lanes.map((l) => l.input),
    [1, 2, 1, 2]
  )
  assert.deepEqual(
    split.lanes.map((l) => l.level),
    [...levels, chain.branchLevel, chain.branchLevel]
  )
  assert.equal(split.lanes[3].fx.length, 0)
  s.undo()
  assert.deepEqual(s.p, preview)
})

test('effect paths follow the selected processor and surface immediately after each join', () => {
  const s = sound('init')
  const part = s.group[0]
  const add = (owner, kind) => insertChoice(s, owner, kind).commit()
  const split = add(part, 'parallel')
  const tail = add(part, 'drive')
  const outer = split.lanes[1]
  const nested = add(outer, 'parallel')
  add(outer, 'filter')
  const [inner, sibling] = nested.lanes
  const first = add(inner, 'edge')
  add(inner, 'drive')

  const { owner, index } = chain.locate(s.p, first)
  const gap = { owner, index: index + 1 }
  const { paths, splits } = chain.insertPaths(s.p, part, gap)
  assert.deepEqual(splits, [
    { owner: split, parent: undefined },
    { owner: nested, parent: outer }
  ])
  const on = (owner) => paths.find((path) => path.owner === owner)
  assert.equal(gap.owner, inner)
  assert.equal(on(inner).index, 1)
  assert.equal(on(sibling).stage, nested)
  assert.equal(on(outer).index, 1)

  const choice = insertChoice(s, part, 'ladder', on(part))
  const preview = choice.hear()
  assert.deepEqual(part.fx, [split, tail])
  const filter = choice.commit()
  assert.deepEqual(part.fx, [split, filter, tail])
  assert.deepEqual(s.p, preview.patch)
})

test('audition a new branch on another split without disturbing the original gap', () => {
  const s = sound('init')
  const part = s.group[0]
  const split = insertChoice(s, part, 'parallel').commit()
  const lane = split.lanes[1]
  const nested = insertChoice(s, lane, 'parallel').commit()
  const tail = insertChoice(s, lane, 'edge').commit()
  s.monitor = lane.id

  const { splits } = chain.insertPaths(s.p, part, { owner: split })
  const target = splits.find(({ owner }) => owner === nested)
  const trial = insertChoice(s, target.owner, 'drive', target)
  const before = copy(s.p)
  const preview = trial.hear()
  assert.equal(preview.monitor, lane.id)
  assert.deepEqual(s.p, before)

  const drive = trial.commit()
  assert.deepEqual(s.p, preview.patch)
  assert.equal(split.lanes.length, 2)
  assert.deepEqual(lane.fx, [nested, tail])
  assert.deepEqual(nested.lanes[2].fx, [drive])
  s.undo()
  assert.deepEqual(s.p, before)
})

test('the proposed branch name accounts for returns in other splits', () => {
  const s = sound('init')
  const split = insertChoice(s, s.group[0], 'parallel').commit()
  const nested = insertChoice(s, split.lanes[0], 'parallel').commit()
  const name = chain.branchName(s.p, split)
  assert.ok(!nested.lanes.some((lane) => lane.name === name))
  insertChoice(s, split, 'filter').commit()
  assert.equal(split.lanes.at(-1).name, name)
})

test('move a processor inside a nested branch and return through either join', () => {
  const s = sound('init')
  const part = s.group[0]
  const split = insertChoice(s, part.sources[0], 'parallel').commit()
  const outer = part.fx[0].lanes[0]
  const [lane, quiet] = split.lanes
  quiet.level = 0
  const filter = insertChoice(s, lane, 'filter').commit()
  const drive = insertChoice(s, lane, 'drive').commit()
  const fx = insertChoice(s, part, 'sweep', { index: 1 }).commit()
  const before = copy(s.p)

  const options = (node) => chain.movePaths(s.p, node)
  const path = (owner) => options(fx).find((p) => p.owner === owner)
  assert.deepEqual(
    options(split).map((p) => p.owner),
    [part, outer]
  )
  assert.equal(moveChoice(s, fx, path(quiet)).hear().monitor, quiet.id)

  const target = path(lane)
  const choice = moveChoice(s, fx, target)
  const end = choice.hear()
  target.index = 1
  const middle = choice.hear()
  assert.deepEqual(s.p, before)
  assert.ok(difference(play(end.patch)(4096).samples, play(middle.patch)(4096).samples) > 1e-5)
  assert.equal(choice.commit(), fx)
  assert.deepEqual(lane.fx, [filter, fx, drive])
  assert.deepEqual(s.p, middle.patch)

  assert.deepEqual(
    options(fx).map((p) => p.owner),
    [part, outer, lane, quiet, split]
  )
  assert.equal(path(outer).index, 1)
  moveChoice(s, fx, path(part)).commit()
  assert.deepEqual(s.p, before)
  s.undo()
  assert.deepEqual(s.p, middle.patch)
})

test('hear a new branch before moving an insert, then undo the move in one step', () => {
  const s = sound('kiln')
  const [shell] = s.group[0].fx
  const rim = shell.lanes[1]
  const [lip, fire] = rim.fx
  const before = copy(s.p)
  const path = chain.movePaths(s.p, fire).find((p) => p.newLane)
  assert.deepEqual(path, chain.branchTarget(s.p, fire, shell))

  const choice = moveChoice(s, fire, path)
  const trial = choice.hear()
  assert.deepEqual(s.p, before)
  assert.ok(difference(play(before)(3072).samples, play(trial.patch)(3072).samples) > 1e-4)
  assert.equal(choice.commit(), fire)
  const lane = shell.lanes[3]
  assert.equal(lane.name, path.newLane)
  assert.equal(lane.level, chain.branchLevel)
  assert.deepEqual(lane.fx, [fire])
  assert.deepEqual(rim.fx, [lip])
  assert.deepEqual(s.p, trial.patch)
  assert.equal(s.state.past.at(-1).name, 'Move Fire · Shell › Rim → Shell › Branch 4')
  s.undo()
  assert.deepEqual(s.p, before)
})

test('changing splits leaves an empty return off, with its fader and assignments intact', () => {
  const s = new Session(library.get('pincer').open().other)
  const part = s.group[0]
  const [pair] = part.fx
  const [body, bite] = pair.lanes
  const [filter] = bite.fx
  assert.equal(chain.branchTarget(s.p, filter, pair), undefined)
  const second = insertChoice(s, part, 'parallel').commit()
  const link = route(s.p, 'velocity', bite, 'level', -10)
  const before = copy(s.p)
  const paths = chain.movePaths(s.p, filter).filter((p) => p.newLane)
  assert.deepEqual(
    paths.map((p) => p.owner),
    [second]
  )
  const choice = moveChoice(s, filter, paths[0])
  const trial = choice.hear()
  assert.deepEqual(s.p, before)
  choice.commit()
  assert.deepEqual(s.p, trial.patch)
  assert.deepEqual(second.lanes.at(-1).fx, [filter])
  assert.deepEqual(bite.fx, [])
  assert.equal(bite.on, 0)
  assert.equal(bite.level, lookup(before, bite.id).level)
  assert.deepEqual(body, lookup(before, body.id))
  assert.equal(s.byId.get(link.to), bite)
  assert.ok(s.p.links.includes(link))
  const dry = copy(s.p)
  lookup(dry, bite.id).on = 1
  assert.ok(difference(play(dry)(3072).samples, play(s.p)(3072).samples) > 1e-4)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('moving the only wet return keeps a signal through the original split', () => {
  const s = sound('init')
  const part = s.group[0]
  const drive = insertChoice(s, part, 'drive').commit()
  const first = s.edit('Wrap', (p) => chain.split(p, drive))
  const next = insertChoice(s, part, 'parallel').commit()
  const target = () => chain.branchTarget(s.p, drive, next)
  const path = target()
  assert.equal(path.empty.state, 'dry')
  const choice = moveChoice(s, drive, path)
  assert.ok(play(choice.hear().patch)(4096).samples.some((x) => Math.abs(x) > 1e-4))

  first.lanes[1].level = 100
  assert.equal(target().empty.state, 'off')
  chain.divide(s.p, first, 1)
  assert.equal(target().empty.state, 'dry')
  first.lanes[0].input = 0
  chain.branch(s.p, first, 1)
  assert.equal(target().empty.state, 'off')
})

test('new destinations follow their split, inherit the input and respect the slot budget', () => {
  const s = sound('init')
  const part = s.group[0]
  const outer = insertChoice(s, part, 'parallel').commit()
  chain.divide(s.p, outer, 1)
  const high = outer.lanes[1]
  const nested = insertChoice(s, high, 'parallel').commit()
  const fx = insertChoice(s, high, 'drive').commit()
  const targets = () => chain.movePaths(s.p, fx).filter((p) => p.newLane)
  assert.equal(chain.branchTarget(s.p, outer, nested), undefined)
  const [inner, path] = targets()
  assert.equal(inner.owner, nested)
  assert.equal(inner.parent, high)
  assert.equal(path.owner, outer)
  assert.equal(path.input, 2)
  const choice = moveChoice(s, fx, path)
  const top = choice.hear()
  path.input = 1
  const low = choice.hear()
  assert.ok(difference(play(top.patch)(4096).samples, play(low.patch)(4096).samples) > 1e-5)
  choice.commit()
  assert.equal(outer.lanes.at(-1).input, 1)
  assert.equal(high.input, 2)
  assert.deepEqual(s.p, low.patch)

  nested.mix = 0
  const muted = moveChoice(s, fx, targets()[0]).hear()
  const added = lookup(muted.patch, nested.id).lanes.at(-1)
  assert.equal(muted.monitor, added.id)
  assert.ok(play(muted.patch, added)(4096).samples.some((x) => Math.abs(x) > 1e-4))
  while (chain.freeSlots(s.p, part) > 0) chain.addPath(s.p, outer)
  assert.deepEqual(targets(), [])
})

test('a moved return keeps both the shared processor and the stroke-specific input', () => {
  const s = sound('kit')
  const wires = s.p.parts.find((b) => b.name === 'Wires')
  const split = insertChoice(s, wires, 'parallel').commit()
  chain.divide(s.p, split, 1)
  const high = split.lanes[1]
  insertChoice(s, high, 'edge').commit()
  const shared = insertChoice(s, high, 'filter').commit()
  s.select(wires.pad, 'B')
  const local = insertChoice(s, high, 'drive').commit()
  const move = (node) => {
    const path = chain.branchTarget(s.p, node, split, s.local)
    path.input = 1
    moveChoice(s, node, path).commit()
    return split.lanes.at(-1)
  }
  const strike = () =>
    renderNote(s.p, { keys: [s.padData.key], pad: wires.pad, alt: false, frames: 4800 })
  const before = strike()
  const one = move(local)
  assert.deepEqual(strike(), before)
  split.on = 0
  const both = move(shared)
  split.on = 1
  assert.equal(s.val(one, 'on'), 1)
  assert.equal(s.val(both, 'on'), 1)
  assert.equal(s.val(both, 'input'), 1)
  s.select(wires.pad, 'A')
  assert.equal(s.val(one, 'on'), 0)
  assert.equal(s.val(both, 'on'), 1)
  assert.equal(s.val(both, 'input'), 2)
})

test('compare both sides of a split on the monitored branch without duplicating the insert', () => {
  const s = sound('init')
  const part = s.group[0]
  const [lane] = insertChoice(s, part, 'parallel').commit().lanes
  const drive = insertChoice(s, lane, 'drive').commit()
  const filter = insertChoice(s, lane, 'filter').commit()
  const split = insertChoice(s, lane, 'parallel').commit()
  insertChoice(s, split.lanes[0], 'sweep').commit()
  s.monitor = lane.id
  const updates = []
  s.notify = (kind) => updates.push(kind)
  const original = copy(s.p)

  const path = chain.movePaths(s.p, filter).find((p) => p.owner === lane)
  const choice = moveChoice(s, filter, path)
  assert.deepEqual(choice.order, [drive, split])
  assert.equal(choice.current(), true)
  assert.equal(choice.hear().monitor, lane.id)

  path.index = 0
  const first = choice.hear()
  assert.deepEqual(lookup(first.patch, lane.id).fx, [filter, drive, split])

  path.index = 1
  assert.deepEqual(choice.hear().patch, original)
  choice.commit()
  assert.deepEqual(updates, [])

  path.index = 2
  assert.equal(choice.current(), false)
  const last = choice.hear()
  assert.deepEqual(lookup(last.patch, lane.id).fx, [drive, split, filter])
  const heard = ({ patch }) => play(patch, lane)(4096).samples
  assert.ok(difference(heard(first), heard(last)) > 1e-5)

  assert.deepEqual(s.p, original)
  assert.equal(choice.commit(), filter)
  assert.deepEqual(s.p, last.patch)
  s.undo()
  assert.deepEqual(s.p, original)
})

test('parallel audition puts the return at the exact gap and commits as one edit', () => {
  const s = sound('init')
  const lane = insertChoice(s, s.group[0], 'parallel').commit().lanes[0]
  const tail = insertChoice(s, lane, 'drive').commit()
  lane.level = 0
  const original = copy(s.p)
  const choice = insertChoice(s, lane, 'ladder', { parallel: true, index: 0 })
  const preview = choice.hear()
  assert.equal(preview.monitor, lane.id)
  assert.deepEqual(s.p, original)
  const filter = choice.commit()
  const [split, after] = lane.fx
  assert.equal(after, tail)
  assert.deepEqual(
    split.lanes.map((l) => l.fx),
    [[], [filter]]
  )
  assert.deepEqual(preview.patch, s.p)
  s.undo()
  assert.deepEqual(s.p, original)
  s.undo(true)
  assert.deepEqual(s.p, preview.patch)
})

test('a split audition and a borrowed effect put only the chosen input through FX', () => {
  const s = sound('init')
  const before = copy(s.p)
  for (const [type, input] of [
    [2, 1],
    [3, 2]
  ]) {
    const place = { parallel: true, division: { type, input } }
    const option = input === 1 ? 'drive' : insertOptions(null, 8).find((m) => m.processor)
    const choice = insertChoice(s, null, option, place)
    const preview = choice.hear()
    assert.deepEqual(s.p, before)
    const fx = choice.commit()
    const split = s.p.bus.at(-1)
    assert.equal(split.type, type)
    assert.deepEqual(split.lanes[input - 1].fx, [fx])
    assert.deepEqual(
      split.lanes.map((l) => l.level),
      [100, 100]
    )
    assert.deepEqual(s.p, preview.patch)
    s.undo()
  }
})

test('Comparing a dry or driven branch beside an existing filter leaves its bindings intact', () => {
  const s = sound('init')
  const part = s.group[0]
  const filter = insertChoice(s, part, 'filter', { index: 0 }).commit()
  const link = route(s.p, 'velocity', filter, 'cut', 12)
  const original = copy(s.p)
  const place = { owner: part, beside: filter, parallel: true, index: 1 }

  const dry = dryBranch(s, place).hear()
  const pair = dry.patch.parts[0].fx[0].lanes
  assert.deepEqual(
    pair.map((l) => l.level),
    [100, 0]
  )
  assert.deepEqual(pair[1].fx, [])
  const effect = insertChoice(s, part, 'drive', place)
  const preview = effect.hear()
  assert.deepEqual(s.p, original)
  const added = effect.commit()
  const [first, second] = part.fx[0].lanes
  assert.equal(first.fx[0], filter)
  assert.equal(s.byId.get(link.to), filter)
  assert.equal(second.fx[0], added)
  assert.deepEqual([first.level, second.level], [100, chain.branchLevel])
  assert.deepEqual(preview.patch, s.p)
  s.undo()
  assert.deepEqual(s.p, original)
})

test('A parallel processor on one stroke keeps the full input on the other', () => {
  for (const division of [undefined, { type: 2, input: 1 }]) {
    const s = sound('kit')
    const part = s.p.parts.find((b) => b.name === 'Wires')
    const filter = insertChoice(s, part, 'filter').commit()
    s.select(part.pad, 'B')
    const original = copy(s.p)
    const place = { beside: filter, parallel: true, division }
    const choice = insertChoice(s, part, 'drive', place)
    const preview = choice.hear()
    const effect = choice.commit()
    const stage = chain.locate(s.p, effect).through.at(-1).stage
    const levels = () => stage.lanes.map((lane) => s.val(lane, 'level'))

    assert.deepEqual(s.p, preview.patch)
    assert.equal(stage.lanes[0].fx[0], filter)
    assert.deepEqual(levels(), [100, division ? 100 : chain.branchLevel])
    if (division)
      assert.deepEqual(
        stage.lanes.map((lane) => s.val(lane, 'input')),
        [2, 1]
      )
    s.select(part.pad, 'A')
    assert.equal(s.val(stage, 'type'), 0)
    assert.deepEqual(levels(), [100, 0])
    s.undo()
    assert.deepEqual(s.p, original)
  }
})

test('an existing processor can hear only the body on one stroke without moving its links', () => {
  const s = sound('kit')
  const wires = s.p.parts.find((b) => b.name === 'Wires')
  const fx = insertChoice(s, wires, 'filter').commit()
  const link = route(s.p, 'velocity', fx, 'cut', 12)
  s.select(wires.pad, 'B')
  const before = copy(s.p)
  const stage = s.edit('Split', (p) => chain.isolate(p, fx, { type: 2, input: 2 }, s.scopeFor(fx)))
  assert.equal(s.val(stage, 'type'), 2)
  assert.deepEqual(
    stage.lanes.map((l) => s.val(l, 'input')),
    [2, 1]
  )
  assert.deepEqual(
    stage.lanes.map((l) => s.val(l, 'level')),
    [100, 100]
  )
  assert.equal(s.byId.get(link.to), fx)
  s.select(wires.pad, 'A')
  assert.equal(s.val(stage, 'type'), 0)
  assert.deepEqual(
    stage.lanes.map((l) => s.val(l, 'level')),
    [100, 0]
  )
  s.undo()
  assert.deepEqual(s.p, before)
})

test('a split on a single source can belong to one drum stroke', () => {
  const s = sound('kit')
  const wires = s.p.parts.find((b) => b.name === 'Wires')
  s.select(wires.pad, 'B')
  const strike = (p, alt) =>
    renderNote(p, { keys: [s.padData.key], pad: wires.pad, alt, frames: 4800 })
  const choice = insertChoice(s, wires.sources[0], 'body', { parallel: true })
  const preview = choice.hear()
  assert.deepEqual(strike(preview.patch, false), strike(s.p, false))
  assert.notDeepEqual(strike(preview.patch, true), strike(s.p, true))
  const body = choice.commit()
  assert.deepEqual(s.p, preview.patch)
  const [split] = groups.destination(wires, wires.sources[0]).fx
  assert.equal(split.on, 0)
  assert.deepEqual(split.lanes[1].fx, [body])
})

test('A stroke-only processor keeps its response when moved onto one source', () => {
  const p = build('Pair', 'Drum')
  const pad = addPad(p, 'Rim', 48)
  const b = addPart(p, 'osc', 'Shell', pad.id)
  addSource(p, b, 'noise')
  const s = new Session(p)
  s.select(pad.id, 'B')
  const [part] = s.group
  const [, noise] = part.sources
  const filter = insertChoice(s, part, 'filter', { index: 0 }).commit()
  s.update(filter, 'cut', 420)
  const original = copy(s.p)
  const hit = (patch, alt) => renderNote(patch, { keys: [pad.key], pad: pad.id, alt, frames: 3600 })
  const move = moveToGap(s, filter, { owner: noise, index: 0 })
  const proposed = move.hear().patch
  assert.deepEqual(hit(proposed, false), hit(original, false))
  assert.notDeepEqual(hit(proposed, true), hit(original, true))
  move.commit()
  assert.deepEqual(s.p, proposed)
  assert.deepEqual(s.p.local, original.local)
  assert.equal(groups.destination(part, noise).fx[0], filter)
  assert.equal(read(s.p, filter, 'on', pad.id + 'A'), 0)
  assert.equal(s.val(filter, 'cut'), 420)
})

test('audition a processor on the partial group and keep the new path in a single edit', () => {
  const s = sound('tack')
  const start = copy(s.p)
  const m = s.group[0].sources[0]
  const choice = insertChoice(s, m, 'drive', { band: true })
  const proposed = choice.hear().patch
  assert.deepEqual(s.p, start)
  const drive = choice.commit()
  assert.deepEqual(s.p, proposed)
  const b = s.p.parts[0]
  const path = groups.destination(b, m, 'band')
  assert.deepEqual(path.fx, [drive])
  assert.equal(groups.destination(b, m), undefined)
  assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)
  s.undo()
  assert.deepEqual(s.p, start)
  s.undo(true)
  assert.deepEqual(s.p, proposed)
})

test('A new oscillator can recover modulation, audio and pitch connections from a sleeping one', () => {
  const s = sound('init')
  const part = s.group[0]
  const target = part.sources[0]
  const driver = sourceChoice(s, part, 'table', { target, mode: 1 }).commit()
  const wire = wireBetween(part, driver, target)
  driver.follows = target.id
  wire.depth = 78
  const touch = route(s.p, 'pressure', wire, 'depth', 21)
  exchangeChoice(s, target, 'noise').commit()
  assert.deepEqual(outputsOf(part, driver), [])
  assert.equal(driver.follows, undefined)
  exchangeChoice(s, target, 'wave').commit()
  assert.deepEqual(outputsOf(part, driver), [target])
  assert.equal(driver.follows, target.id)

  for (const model of ['noise', 'osc', 'table', 'take', 'pulse'])
    exchangeChoice(s, driver, model).commit()
  assert.deepEqual(outputsOf(part, driver), [target])
  assert.equal(driver.follows, target.id)
  assert.equal(wireBetween(part, driver, target), wire)
  assert.equal(wire.depth, 78)
  assert.deepEqual(
    s.p.links.filter((l) => l.to === wire.id),
    [touch]
  )
  assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)
})
