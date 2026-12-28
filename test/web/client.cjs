'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { addPart, publish } = require('../../src/editor/model/compose.js')
const { media } = require('../../src/editor/model/material.js')
const { MidiTake } = require('../../src/editor/model/midi_take.js')
const { copy, lookup } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { pastePad, copyPad } = require('../../src/editor/model/transfer.js')
const { client } = require('../../src/host/editor/client.js')
const { nodeIds } = require('../../src/knf/patch/catalog.js')
const { dismissPreview } = require('../../src/editor/workspace/preview.js')

function studio(key = 'undertow', switchable = false, update = () => {}) {
  const packets = []
  const U = {
    layout: 'Desk',
    v: { frames: {}, detail: new Set(), collapsed: new Set() },
    refresh() {},
    load(_, { patch, other, second }) {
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

test('opening the editor and moving automation from the DAW sends no edits', () => {
  const { s, host, audio, packets } = studio()
  assert.equal(host.device, 'Voice')
  assert.equal(audio.sampleRate, 44100)
  host.receive({ rate: 48000, values: [[nodeIds.main, 'level', -5.5]] })
  assert.equal(s.p.main.level, -5.5)
  assert.equal(audio.sampleRate, 48000)
  assert.deepEqual(packets, [])
})

test('a replacement drops the old pending save and keeps subsequent edits local', async () => {
  const { U, s, host, packets, types } = studio('glass')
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
  U.layout = 'Rack'
  U.v.frames['n10.mode'] = { mode: 'Ring', i: 4 }
  host.rememberView()
  host.rememberView()
  assert.deepEqual(types(), ['poll', 'view'])
  assert.deepEqual(Object.keys(packets[1]), ['type', 'state'])
  assert.equal(packets[1].state.layout, 'Rack')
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
    take.hear(event)
  })
  const rule = Number(s.p.mods.find((m) => m.kind === 'repeat').id.slice(1))
  const level = s.p.main.level
  const reply = (strikes) =>
    host.receive({ rate: 48000, values: [[nodeIds.main, 'level', level - 1]], strikes })
  const attack = [12, 1, 60, 60, 0, 0, rule, 96, 0, 0, 0, 11]
  const release = [12, 2, rule, 11, 12000, 0.25, 0, 0, 0, 0, 0, 0]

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
  const candidate = library.get('glass').open().patch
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
