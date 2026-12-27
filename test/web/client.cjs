'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const M = require('./setup.cjs')
require('../../src/host/editor/client.js')

function studio(key = 'undertow', switchable = false) {
  const packets = []
  const U = {
    layout: 'Desk',
    v: { frames: {}, detail: new Set(), collapsed: new Set() },
    refresh() {},
    load(_, { patch, other, second }) {
      this.s = new M.Session(patch, notify, other, second)
      this.audio.program(this.s.p, '', { restart: true })
    }
  }
  function notify(type, change) {
    const audio = U.audio
    if (type === 'value') audio.value(change.node, change.key, change.value)
    else {
      audio.commit()
      if (type === 'structure') audio.program(U.s.p, U.s.solo, change)
    }
  }
  const host = M.client(U, (raw) => {
    packets.push(raw.startsWith('{') ? JSON.parse(raw) : { type: raw })
  })
  U.audio = host.audio({ update() {}, error: assert.fail })
  const { patch } = M.library.get(key).open()
  host.receive({ rate: 44100, switchable, file: M.media.pack(patch), values: [] })
  return { U, s: U.s, audio: U.audio, host, packets, types: () => packets.map((p) => p.type) }
}

test('opening the editor and moving automation from the DAW sends no edits', () => {
  const { s, host, audio, packets } = studio()
  assert.equal(host.device, 'Voice')
  assert.equal(audio.sampleRate, 44100)
  host.receive({ rate: 48000, values: [[M.nodeIds.main, 'level', -5.5]] })
  assert.equal(s.p.main.level, -5.5)
  assert.equal(audio.sampleRate, 48000)
  assert.deepEqual(packets, [])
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
  const file = M.media.open(packets.at(-1).file)
  assert.equal(file.patch.main.level, -7)
  assert.equal(file.other.main.level, 0)
  assert.equal(file.view.layout, 'Desk')

  // a reply to a request issued before the last move must not undo it.
  host.receive({ rate: 48000, values: [[M.nodeIds.main, 'level', 0]] })
  assert.equal(dial.value, -7)
  host.poll()
  host.receive({ rate: 48000, values: [[M.nodeIds.main, 'level', -11]] })
  assert.equal(dial.value, -11)
})

test('reassigning a lane and switching sides each publish one live revision', async () => {
  const { s, packets, types } = studio()
  const macro = s.byId.get(s.p.automation[0])
  s.edit('Reassign', (patch) => M.publish(patch, macro, 3))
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
  assert.deepEqual(M.media.open(next.file).other.automation, [macro.id])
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
  assert.ok(JSON.stringify(stored).length < JSON.stringify(M.media.pack(s.p)).length / 4)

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
  M.media.open(replacement.file)
})

test('the native page can validate and plot without web playback', () => {
  const vm = require('node:vm')
  const { fragments } = require('../../tools/editor.cjs')
  const { pack } = require('../../tools/library.cjs')
  const { entries } = pack()
  const parts = fragments()
  assert.equal(parts.length, entries.length + 1)
  const html = parts.reduce(
    (out, part, i) => (i ? out + JSON.stringify(entries[i - 1].file) + part : part),
    ''
  )
  const frame = vm.createContext({ atob, TextEncoder, TextDecoder, structuredClone })
  for (const [, text] of html.matchAll(/<script data-runtime>([\s\S]*?)<\/script>/g))
    vm.runInContext(text, frame)
  const api = frame.KNF.Instruments
  assert.equal(api.library.size, entries.length)
  assert.equal(api.runtime, undefined)
  assert.equal(api.encodeTo, undefined)
  assert.equal(api.library.get('hold').open().patch.device, 'Drum')
  const plot = api.math.waveform(api.create('osc', 'n1'), 48000)
  assert.ok(plot.every(Number.isFinite) && plot.some((n) => Math.abs(n) > 0.01))
})

test('the standalone host leaves the instrument switch available on Voice and Drum', () => {
  for (const key of ['undertow', 'hold']) {
    const { host, packets, s } = studio(key, true)
    assert.equal(host.device, undefined)
    assert.equal(s.p.device, M.library.get(key).device)
    assert.deepEqual(packets, [])
  }
})

test('browsing sounds keeps live controls under the fingers', () => {
  const { audio, packets } = studio()
  audio.pressure(0.44)
  audio.bend(-1.2)
  audio.program(M.library.get('glaze').open().patch, '', { restart: true })
  assert.equal(packets[2].type, 'program')
  assert.deepEqual(packets.slice(3), packets.slice(0, 2))
})

test('a temporary sound never publishes its new knobs or recordings to the host project', async () => {
  const { s, audio, packets, types } = studio('emptyKit')
  const held = M.library.get('hold').open().patch
  const candidate = M.copy(s.p)
  const pad = M.pastePad(candidate, M.copyPad(held, held.pads[0]))
  const before = M.media.pack(s.p)
  audio.audition(candidate)
  assert.equal(packets[0].type, 'audition')
  assert.equal(packets[0].file.recordings.length, 3)
  assert.equal(packets[0].file.pads.at(-1).id, pad.id)
  audio.audition(null)
  assert.deepEqual(packets[3], { type: 'audition' })
  assert.deepEqual(types(), ['audition', 'solo', 'listen', 'audition', 'solo', 'listen'])
  assert.deepEqual(M.media.pack(s.p), before)
  assert.equal(s.state.past.length, 0)

  // the audition cannot prime reuse of material that the host never saved.
  audio.program(s.p)
  assert.equal(packets.at(-1).type, 'program')
  assert.equal(packets.at(-1).file.recordings, undefined)
  s.edit('Keep', (p) => M.pastePad(p, M.copyPad(held, held.pads[0])))
  await Promise.resolve()
  const kept = packets.filter((p) => p.type === 'program').at(-1)
  assert.equal(kept.file.recordings.length, 3)
  assert.ok(!kept.reuse)
})

test('showing a hidden window clears the audition without sending commands or losing undo', async () => {
  const { U, s, host, audio, packets } = studio()
  M.UI = U
  require('../../src/editor/workspace/app.js')
  const dial = s.param(s.p.main, 'level')
  const before = dial.value
  dial.begin()
  dial.set(-8)
  dial.end()
  await Promise.resolve()

  const take = new M.MidiTake(2)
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
    pressure: { set: audio.pressure }
  })

  host.poll()
  audio.pressure(0.6)
  audio.bend(-1)
  audio.audition(M.library.get('glaze').open().patch)
  const n = packets.length
  host.receive({ clearPreview: true, rate: 48000, values: [[M.nodeIds.main, 'level', 0]] })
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
  const candidate = M.library.get('glass').open().patch
  const original = s.byId.get(s.p.automation[0])
  const other = M.lookup(candidate, candidate.automation[0])
  assert.equal(original.id, other.id)
  const previous = other.value
  audio.audition(candidate, true)
  assert.equal(packets[0].whole, true)
  host.receive({ rate: 48000, values: [[Number(original.id.slice(1)), 'value', 84]] })
  assert.equal(original.value, 84)
  assert.equal(other.value, previous)
  audio.audition(null)
  assert.deepEqual(packets[3], { type: 'audition' })
})
