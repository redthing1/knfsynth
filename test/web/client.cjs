'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, defaultPresets } = require('./setup.cjs')
const { addPart, publish } = require('../../src/editor/model/compose.js')
const { media } = require('../../src/editor/model/material.js')
const { MidiTake } = require('../../src/editor/model/midi_take.js')
const { copy, lookup } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { pastePad, copyPad } = require('../../src/editor/model/transfer.js')
const { Desk } = require('../../src/editor/workspace/desk/positions.js')
const { client } = require('../../src/host/editor/client.js')
const { nodeIds } = require('../../src/knf/patch/catalog.js')
const { dismissPreview } = require('../../src/editor/workspace/preview.js')

function studio(key = 'undertow', switchable = false, update = () => {}) {
  const packets = []
  const U = {
    layout: 'Desk',
    v: { desk: new Desk(), frames: {}, detail: new Set(), collapsed: new Set() },
    refresh() {},
    load(slot, { patch, other, second }) {
      this.slot = slot
      this.s = new Session(patch, notify, other, second)
      this.audio.program(this.s.p, '', { restart: true })
    }
  }
  function notify(type, change) {
    const audio = U.audio
    if (type === 'value') audio.value(change.node, change.key, change.value)
    else {
      audio.commit(change?.follow)
      if (type === 'structure') audio.program(U.s.p, U.s.solo, change)
    }
  }
  const host = client(
    {
      editor: {
        get session() {
          return U.s
        },
        get view() {
          return U.v
        },
        get layout() {
          return U.layout
        },
        documents: { load: U.load.bind(U) }
      },
      refresh: U.refresh,
      dismissPreview() {
        dismissPreview({ session: U.s, audio: U.audio }, U)
      }
    },
    (raw) => {
      packets.push(raw.startsWith('{') ? JSON.parse(raw) : { type: raw })
    }
  )
  U.audio = host.audio({ update, error: assert.fail })
  const { patch } = library.get(key).open()
  host.receive({ rate: 44100, switchable, file: media.pack(patch), values: [] })
  return { U, s: U.s, audio: U.audio, host, packets, types: () => packets.map((p) => p.type) }
}

test('a power comparison sends no patch and a tap lands before the comparison ends', () => {
  const { s, audio, packets, types } = studio('latch')
  const m = s.p.parts[0].sources[0]
  packets.length = 0
  audio.comparePower(m.id, s.p.parts[0].pad + 'B')
  audio.comparePower()
  assert.deepEqual(packets, [
    { type: 'comparePower', id: Number(m.id.slice(1)), local: 2 },
    { type: 'comparePower', id: 0, local: 0 }
  ])

  packets.length = 0
  audio.comparePower(m.id)
  audio.value(m, 'on', 0)
  audio.comparePower()
  assert.deepEqual(types(), ['comparePower', 'panel', 'comparePower'])
})

test('native defaults start in the factory list and edits keep their own slot', () => {
  const { entries } = require('../../tools/library.js').pack()
  const { host, U } = studio()
  for (const key of Object.values(defaultPresets)) {
    const { file } = entries.find((e) => e.key === key)
    host.receive({ file, rate: 48000, values: [] })
    assert.equal(U.slot, key)
    const edit = copy(file)
    media.sides(edit).patch.main.level -= 1
    host.receive({ file: edit, rate: 48000, values: [] })
    assert.equal(U.slot, 'instance')
  }
})

test('opening the editor and moving automation from the DAW sends no edits', () => {
  const { s, host, audio, packets } = studio()
  assert.equal(host.device, 'Voice')
  assert.equal(audio.sampleRate, 44100)
  host.receive({ rate: 48000, values: [[nodeIds.main, 'level', -5.5]] })
  assert.equal(s.p.main.level, -5.5)
  assert.equal(audio.sampleRate, 48000)
  assert.deepEqual(packets, [])
})

test('Native captures follow audio across meter polls and stop on a host replacement', async () => {
  const { audio, host, packets } = studio()
  const take = audio.capture.start()
  await Promise.resolve()
  const { id, rate } = packets[0]
  assert.equal(rate, 44100)
  host.receive({ rate, values: [], capture: { id, samples: [-0.125, 0.25] } })
  audio.capture.stop()
  host.receive({ rate, values: [], capture: { id, samples: [0.125], done: true } })
  assert.deepEqual(await take, { rate, samples: Float32Array.of(-0.125, 0.25, 0.125) })
  const recent = audio.capture.recent()
  await Promise.resolve()
  const request = packets.at(-1)
  assert.ok(request.recent && request.rate === rate)
  host.receive({
    rate,
    values: [],
    capture: { id: request.id, samples: [0.375, 0.25], done: true }
  })
  assert.deepEqual(await recent, { rate, samples: Float32Array.of(0.375, 0.25) })
  const next = audio.capture.start()
  await Promise.resolve()
  host.receive({ rate, values: [], capture: { id, samples: [0.5], done: true } })
  host.receive({ rate, values: [], file: media.pack(library.get('sunroom').open().patch) })
  assert.equal(await next, null)
})

test('a replacement drops the old pending save and keeps subsequent edits local', async () => {
  const { U, s, host, packets, types } = studio('sunroom')
  host.poll()
  s.param(s.p.main, 'level').set(-9)
  const file = media.pack(library.get('crowded').open().patch)
  host.receive({ file, rate: 48000, values: [], replacement: 41 })
  await Promise.resolve()
  assert.deepEqual(types(), ['poll', 'opened 41'])

  const next = U.s
  next.param(next.p.main, 'level').set(-14)
  await Promise.resolve()
  assert.deepEqual(types().slice(2), ['panel', 'finish', 'remember'])
  assert.equal(media.open(packets.at(-1).file).patch.main.level, -14)
  host.receive({ rate: 48000, values: [] })
  next.undo()
  assert.equal(next.p.main.level, file.main.level)
})

test('navigation travels alone without swallowing host automation or repeating a commit', async () => {
  const { U, s, host, packets, types } = studio()
  host.rememberView()
  assert.deepEqual(types(), [])
  host.poll()
  U.layout = 'Time'
  U.v.frames['n10.mode'] = { mode: 'Ring', i: 4 }
  host.rememberView()
  host.rememberView()
  assert.deepEqual(types(), ['poll', 'view'])
  assert.deepEqual(Object.keys(packets[1]), ['type', 'state'])
  assert.equal(packets[1].state.layout, 'Time')
  assert.deepEqual(packets[1].state.frames, U.v.frames)
  host.receive({ rate: 48000, values: [[nodeIds.main, 'level', -5]] })
  const dial = s.param(s.p.main, 'level')
  assert.equal(s.p.main.level, -5)
  dial.begin()
  dial.set(-8)
  U.layout = 'Desk'
  dial.end()
  host.rememberView()
  await Promise.resolve()
  host.rememberView()
  assert.deepEqual(types(), ['poll', 'view', 'panel', 'finish', 'remember'])
  assert.equal(packets.at(-1).file.view.layout, 'Desk')
})

test('a drag sends small changes then saves both sides once', async () => {
  const { s, packets, types, host } = studio()
  const dial = s.param(s.p.main, 'level')
  host.poll()
  host.poll()
  dial.begin()
  dial.set(-9)
  await Promise.resolve()
  dial.set(-7)
  dial.end()
  await Promise.resolve()

  assert.deepEqual(types(), ['poll', 'panel', 'panel', 'finish', 'remember'])
  assert.equal(packets[1].changes[0].value, -9)
  assert.equal(packets[2].changes[0].value, -7)
  const file = media.open(packets.at(-1).file)
  assert.equal(file.patch.main.level, -7)
  assert.equal(file.other.main.level, 0)
  assert.equal(file.view.layout, 'Desk')

  // a reply to a request issued before the last move must not undo it.
  host.receive({ rate: 48000, values: [[nodeIds.main, 'level', 0]] })
  assert.equal(dial.value, -7)
  host.poll()
  host.receive({ rate: 48000, values: [[nodeIds.main, 'level', -11]] })
  assert.equal(dial.value, -11)
})

test('a stale control snapshot still delivers every MIDI gate to its original side', () => {
  const take = new MidiTake(2)
  const events = []
  const { s, host, audio } = studio('relay', false, (event) => {
    events.push(event.type)
    if (event.type === 'generated') assert.equal(event.accent, 2)
    take.hear(event)
  })
  const rule = Number(s.p.mods.find((m) => m.kind === 'repeat').id.slice(1))
  const level = s.p.main.level
  const reply = (strikes) =>
    host.receive({ rate: 48000, values: [[nodeIds.main, 'level', level - 1]], strikes })
  const attack = [13, 1, 60, 60, 0, 0, rule, 96, 0, 0, 0, 11, 2]
  const release = [13, 2, rule, 11, 12000, 0.25, 0, 0, 0, 0, 0, 0, 0]

  take.begin()
  host.poll()
  audio.bend(1)
  reply(attack)
  take.finish()
  assert.equal(take.closing, true)

  host.poll()
  audio.pressure(0.7)
  reply(release)
  assert.equal(take.recording, false)
  assert.equal(take.clip.length, 1)
  assert.equal(take.clip[0].end, 0.25)
  assert.equal(s.p.main.level, level)

  host.poll()
  s.compare(1)
  reply(attack)
  assert.deepEqual(events, ['generated', 'ended'])
})

test('a new macro reaches the host on the active side in the creation edit', async () => {
  const { s, packets } = studio()
  const old = [...s.p.automation]
  const macro = s.edit('Add macro', () => s.newMovement('macro'))
  await Promise.resolve()
  const programs = packets.filter((p) => p.type === 'program')
  assert.equal(programs.length, 1)
  const { file } = programs[0]
  assert.deepEqual(file.sides[0].automation, [...old, macro.id])
  assert.deepEqual(file.sides[1].automation, old)
})

test('reassigning a lane and switching sides each publish one live revision', async () => {
  const { s, packets, types } = studio()
  const macro = s.byId.get(s.p.automation[0])
  s.edit('Reassign', (patch) => publish(patch, macro, 3))
  await Promise.resolve()
  assert.deepEqual(
    types().filter((m) => m !== 'finish'),
    ['program']
  )
  const current = packets.find((p) => p.type === 'program')
  assert.equal(current.restart, false)
  assert.equal(current.patch, undefined)
  assert.deepEqual(current.file.sides[0].automation, ['', '', macro.id])
  packets.length = 0

  s.compare(1)
  await Promise.resolve()
  const next = packets.find((p) => p.type === 'program')
  assert.equal(next.restart, false)
  assert.equal(next.revision, current.revision + 1)
  assert.equal(next.file.active, 1)
  assert.deepEqual(media.open(next.file).other.automation, [macro.id])
})

test('a host slot switches Repeat between steps and MIDI without writing edits back', async () => {
  const { s, host, packets } = studio('sprocket')
  const rule = s.p.mods.find((m) => m.kind === 'repeat')
  const node = Number(rule.id.slice(1))
  s.edit('MIDI return', () => (rule.channel = 2))
  await Promise.resolve()
  s.edit('Assign', (p) => publish(p, rule, 5, 'playback'))
  await Promise.resolve()
  const file = packets.at(-1).file
  assert.equal(media.open(file).patch.automation[4], rule.id + '.playback')
  packets.length = 0

  const seen = []
  s.param(rule, 'playback').watch((p) => seen.push(p.format()))
  for (const value of [0, 1, 0]) host.receive({ rate: 48000, values: [[node, 'playback', value]] })
  assert.deepEqual(seen, ['MIDI', 'Steps', 'MIDI', 'Steps'])
  assert.deepEqual(packets, [])

  s.edit('Rename', () => (rule.name = 'Answer'))
  await Promise.resolve()
  const update = packets.at(-1)
  assert.equal(update.type, 'program')
  assert.ok(update.follow.some(([id, key]) => id === node && key === 'playback'))
  s.compare(1)
  assert.equal(s.reflect(rule.id, 'playback', 0), false)
  assert.equal(s.byId.get(rule.id).playback, 1)
  s.compare(0)
  assert.equal(rule.playback, 0)
})

test('partial strokes and per-step holds reach native playback without reinstalling the patch', async () => {
  const { s, audio, packets, types } = studio()
  const source = s.p.parts[0].sources[0]
  const event = s.p.seq.events[0]
  const mod = s.p.mods.find((m) => m.kind === 'lfo')
  audio.value(source, 'partials', source.partials)
  audio.value(event, 'holds', { [mod.id]: -0.75 })
  await Promise.resolve()
  assert.deepEqual(types(), ['panel'])
  const [shape, holds] = packets[0].changes
  assert.equal(shape.kind, source.kind)
  assert.deepEqual(shape.drawing, source.partials)
  assert.deepEqual(holds.holds, [Number(mod.id.slice(1)), -0.75])
})

test('ordinary kit edits and side changes reuse the original recordings', async () => {
  const { s, packets, types } = studio('hold')
  s.param(s.p.main, 'level').set(-9.75)
  await Promise.resolve()
  assert.deepEqual(types(), ['panel', 'finish', 'remember'])
  const stored = packets.at(-1).file
  assert.equal(stored.recordings, undefined)
  assert.equal(stored.sides[0].main.level, -9.75)
  assert.ok(JSON.stringify(stored).length < JSON.stringify(media.pack(s.p)).length / 4)

  s.compare(1)
  await Promise.resolve()
  const changed = packets.find((p) => p.type === 'program')
  assert.equal(changed.reuse, true)
  assert.equal(changed.file.recordings, undefined)
  const first = s.p.parts[0].sources[0]
  s.edit('Another take', () => (first.asset = { id: 'deepTap' }))
  await Promise.resolve()
  const replacement = packets.filter((p) => p.type === 'program').at(-1)
  assert.ok(!replacement.reuse)
  assert.ok(replacement.file.recordings.some((row) => row.id === 'deepTap'))
  media.open(replacement.file)
})

test('the standalone host leaves the instrument switch available on Voice and Drum', () => {
  for (const key of ['undertow', 'hold']) {
    const { host, packets, s } = studio(key, true)
    assert.equal(host.device, undefined)
    assert.equal(s.p.device, library.get(key).device)
    assert.deepEqual(packets, [])
  }
})

test('browsing sounds keeps live controls under the fingers', () => {
  const { audio, packets } = studio()
  audio.pressure(0.44)
  audio.bend(-1.2)
  audio.wheel(0.57)
  audio.program(library.get('glaze').open().patch, '', { restart: true })
  assert.equal(packets[3].type, 'program')
  assert.deepEqual(packets.slice(4), packets.slice(0, 3))
})

test('a temporary sound never publishes its new knobs or recordings to the host project', async () => {
  const { s, audio, packets, types } = studio('emptyKit')
  const held = library.get('hold').open().patch
  const candidate = copy(s.p)
  const pad = pastePad(candidate, copyPad(held, held.pads[0]))
  const before = media.pack(s.p)
  audio.audition(candidate)
  assert.equal(packets[0].type, 'audition')
  assert.equal(packets[0].file.recordings.length, 3)
  assert.equal(packets[0].file.pads.at(-1).id, pad.id)
  audio.audition(null)
  assert.deepEqual(packets[3], { type: 'audition' })
  assert.deepEqual(types(), ['audition', 'solo', 'listen', 'audition', 'solo', 'listen'])
  assert.deepEqual(media.pack(s.p), before)
  assert.equal(s.state.past.length, 0)

  // the audition cannot prime reuse of material that the host never saved.
  audio.program(s.p)
  assert.equal(packets.at(-1).type, 'program')
  assert.equal(packets.at(-1).file.recordings, undefined)
  s.edit('Keep', (p) => pastePad(p, copyPad(held, held.pads[0])))
  await Promise.resolve()
  const kept = packets.filter((p) => p.type === 'program').at(-1)
  assert.equal(kept.file.recordings.length, 3)
  assert.ok(!kept.reuse)
})

test('scrubbing an audition sends only changed controls and keeps them out of the document', () => {
  const { audio, s, packets, types } = studio('luma')
  const original = copy(s.p)
  const first = copy(original)
  first.main.level = -9
  audio.audition(first)
  const next = copy(first)
  next.main.level = -14
  audio.audition(next)
  audio.audition(copy(next))
  assert.deepEqual(types(), ['audition', 'audition'])
  assert.deepEqual(
    packets.map((p) => p.changes[0].value),
    [-9, -14]
  )
  for (const packet of packets) {
    assert.equal(packet.file, undefined)
    assert.deepEqual(
      packet.restore.map((c) => c.value),
      [original.main.level]
    )
  }
  const other = copy(next)
  addPart(other, 'noise')
  audio.audition(other)
  assert.equal(packets[2].file.parts.length, original.parts.length + 1)
  audio.audition(null)
  assert.deepEqual(s.p, original)
  assert.equal(s.hasHistory, false)
})

test('showing a hidden window clears the audition without sending commands or losing undo', async () => {
  const { U, s, host, audio, packets } = studio()
  const dial = s.param(s.p.main, 'level')
  const before = dial.value
  dial.begin()
  dial.set(-8)
  dial.end()
  await Promise.resolve()

  const take = new MidiTake(2)
  s.state.takes.set('rule', take)
  take.begin()
  let notice
  Object.assign(U, {
    say: (text) => (notice = text),
    peek() {},
    clearKeys() {},
    endAudition: () => audio.audition(null),
    setLoop: audio.loop,
    setSolo: audio.solo,
    wheel: { set: audio.wheel },
    pressure: { set: audio.pressure }
  })

  host.poll()
  audio.wheel(0.4)
  audio.pressure(0.6)
  audio.bend(-1)
  audio.audition(library.get('glaze').open().patch)
  const n = packets.length
  host.receive({ clearPreview: true, rate: 48000, values: [[nodeIds.main, 'level', 0]] })
  await Promise.resolve()
  assert.match(notice, /hidden/)
  assert.equal(take.recording, false)
  assert.equal(dial.value, -8)
  assert.equal(packets.length, n)
  await audio.hit({ id: 'new', key: 61, v: 94 })
  assert.equal(packets.at(-1).type, 'on')
  s.undo()
  assert.equal(s.p.main.level, before)
})

test('a whole-sound audition keeps host lanes bound to the current sound', () => {
  const { s, audio, host, packets } = studio('bass')
  const candidate = library.get('sunroom').open().patch
  const original = s.byId.get(s.p.automation[0])
  const other = lookup(candidate, candidate.automation[0])
  assert.equal(original.id, other.id)
  const previous = other.value
  audio.audition(candidate, { whole: true })
  assert.equal(packets[0].whole, true)
  host.receive({ rate: 48000, values: [[Number(original.id.slice(1)), 'value', 84]] })
  assert.equal(original.value, 84)
  assert.equal(other.value, previous)
  audio.audition(null)
  assert.deepEqual(packets[3], { type: 'audition' })
})

test('an unrelated graph edit keeps live lanes, a deliberate edit takes its own values', async () => {
  const { s, packets } = studio()
  const published = () => packets.filter((p) => p.type === 'program').at(-1)
  const macro = s.byId.get(s.p.automation[0])
  const lane = Number(macro.id.slice(1))
  const follows = (target, field) =>
    (published().follow ?? []).some(([node, key]) => node === target && key === field)

  s.edit('Rename', () => (macro.name = 'Distance'))
  await Promise.resolve()
  assert.ok(follows(lane, 'value'))
  assert.ok(follows(nodeIds.main, 'level'))

  s.edit('Edit sound and volume', (p) => {
    addPart(p, 'osc', 'Another')
    p.main.level = -7
  })
  assert.ok(follows(lane, 'value'))
  assert.ok(!follows(nodeIds.main, 'level'))
  s.undo()
  assert.ok(follows(lane, 'value'))
  assert.ok(!follows(nodeIds.main, 'level'))

  s.compare(1)
  await Promise.resolve()
  assert.equal(published().file.active, 1)
  assert.equal(published().follow, undefined)

  s.useSound(library.get('relay').open().patch)
  assert.equal(published().follow, undefined)
})

test('native table edits send one period and keep A/B independent', async () => {
  const { U, host, audio, packets } = studio()
  const file = media.pack(library.get('estuary').open().patch)
  const source = (p) => p.parts[0].sources[0]
  const frames = (p) => source(p).cycles.rows[0].frames
  const waveCount = source(file).cycles.rows.reduce((n, r) => n + r.frames.length, 0)
  host.receive({ file, waveCount, rate: 48000, replacement: 4, values: [] })

  const s = U.s
  s.param(s.p.main, 'level').set(-11)
  await Promise.resolve()
  assert.deepEqual(packets.at(-1).waves, [])
  const original = frames(s.p)[0].samples
  const painted = original.slice()
  painted[9] = 0.123456789012345
  s.edit('Paint', () => {
    frames(s.p)[0].samples = Object.freeze(painted)
    source(s.p).cycles.group = [6, 9]
  })
  await Promise.resolve()
  const panel = packets.find((m) => m.type === 'panel' && m.waves)
  const moved = panel.changes[0].drawing.rows[0].frames[0].samples
  assert.deepEqual(panel.waves, [[moved, painted]])
  const snapshot = packets.at(-1)
  assert.deepEqual(snapshot.waves, [])
  const [a, b] = snapshot.file.sides
  assert.deepEqual(source(a).cycles.group, [6, 9])
  assert.equal(source(b).cycles.group, undefined)
  assert.equal(frames(a)[0].samples, moved)
  assert.notEqual(frames(b)[0].samples, moved)
  assert.equal(frames(a)[1].samples, frames(b)[1].samples)
  assert.deepEqual(frames(file)[0].samples, original)

  const audition = copy(s.p)
  frames(audition)[0].samples[9] = -0.22
  audio.audition(audition)
  audio.audition(null)
  const trial = packets.find((p) => p.type === 'audition')
  const preview = trial.changes[0].drawing.rows[0].frames
  assert.equal(trial.file, undefined)
  assert.deepEqual(trial.waves, [[preview[0].samples, frames(audition)[0].samples]])
  assert.equal(preview[1].samples, frames(a)[1].samples)
  assert.equal(trial.restore[0].drawing.rows[0].frames[0].samples, moved)
  assert.deepEqual(packets.at(-1), { type: 'audition' })
  s.compare(1)
  await Promise.resolve()
  const current = packets.filter((p) => p.type === 'program').at(-1)
  assert.deepEqual(current.waves, [])
  assert.equal(frames(current.file.sides[0])[0].samples, moved)
  s.compare(0)
  s.undo()
  await Promise.resolve()
  assert.equal(source(s.p).cycles.group, undefined)
  assert.deepEqual(frames(s.p)[0].samples, original)
  assert.deepEqual(packets.at(-1).waves, [])
})

test('native strokes keep parked cycles independent of recordings', async () => {
  const { s, packets, audio } = studio('hold')
  const part = s.p.parts[0]
  s.swapModule(part.sources[0], 'table')
  await Promise.resolve()
  const source = part.sources[0]
  const key = source.id + '.cycles'
  const scope = part.pad + 'B'
  const frames = copy(source.cycles.rows[0].frames)
  const packet = () => packets.filter((p) => p.file).at(-1)
  const shared = packet().file.sides[0].parts[0].sources[0].cycles.rows[0].frames
  assert.equal(packet().waves.length, frames.length)
  assert.equal(packet().reuse, true)

  const draw = async (level) => {
    frames[1].samples[1] = level
    audio.value(source, 'cycles', frames, scope)
    await Promise.resolve()
    const sent = packets.at(-1)
    assert.equal(sent.changes[0].local, 2)
    assert.equal(sent.changes[0].drawing[0].samples, shared[0].samples)
    const id = sent.changes[0].drawing[1].samples
    assert.deepEqual(sent.waves, [[id, frames[1].samples]])
    return id
  }
  const first = await draw(0.14)
  const last = await draw(-0.24)
  assert.notEqual(first, last)
  s.edit('Paint stroke', (p) => {
    p.local[scope] = { [key]: frames }
  })
  await Promise.resolve()
  assert.deepEqual(packet().waves, [])
  assert.equal(packet().file.sides[0].local[scope][key][1].samples, last)

  s.swapModule(part.sources[0], 'take')
  await Promise.resolve()
  const parked = packet().file.sides[0].parts[0].sources[0].variants.table
  assert.equal(parked.locals[scope][key][1].samples, last)
  assert.deepEqual(packet().waves, [])
  assert.equal(packet().file.recordings, undefined)
})

test('scrubbing a draft wave only delivers its changed drawing to the audition', () => {
  const { s, audio, packets } = studio('luma')
  const next = copy(s.p)
  const b = addPart(next, 'table')
  audio.audition(next, { solo: b.id })
  const moved = copy(next)
  const source = moved.parts.at(-1).sources[0]
  const first = source.cycles.rows[0].frames[0]
  first.samples = first.samples.map((v) => v / 2)
  audio.audition(moved, { solo: b.id })
  const last = packets.at(-1)
  assert.equal(last.file, undefined)
  assert.equal(last.type, 'audition')
  assert.equal(last.changes.length, 1)
  assert.equal(last.changes[0].kind, 'table')
  const drawing = last.changes[0].drawing
  const periods = new Map(last.waves)
  for (const row of drawing.rows)
    for (const frame of row.frames) frame.samples = periods.get(frame.samples)
  assert.deepEqual(drawing, source.cycles)
  audio.audition(null)
  assert.equal(s.p.parts.length, moved.parts.length - 1)
  assert.equal(s.hasHistory, false)
})
