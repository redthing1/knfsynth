'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { engine, library, math, renderNote } = require('./setup.cjs')
const {
  addPart,
  addSource,
  route,
  clean: patchClean,
  insert,
  addEvent,
  replace,
  addPad,
  addMod
} = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { wireBetween } = require('../../src/editor/model/oscillators.js')
const { validate, media } = require('../../src/editor/model/material.js')
const { copy, partTypes } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { shapes, fields } = require('../../src/knf/patch/catalog.js')
const { host } = require('./support/host.cjs')

const energy = (x) => x.reduce((s, v) => s + v * v, 0) / x.length
const error = (x, y) => energy(x.map((v, i) => v - y[i]))
const play = (p, ms = 200) => {
  const a = host(p)
  a.on()
  return a.run(ms)
}

test('Preroll silence leaves a fresh attack unchanged. A live volume edit still fades', () => {
  const p = build('Attack')
  addPart(p, 'osc', 'Tone', '', { shape: 0 }, { a: 0.3, s: 100 })
  const first = host(p)
  const delayed = host(p)
  delayed.run(48)
  first.on()
  delayed.on()
  assert.deepEqual(first.run(32), delayed.run(32))

  first.change(p.main, 'level', -36)
  const changed = first.run(48)
  const steady = delayed.run(48)
  assert.ok(energy(changed.slice(0, 32)) > 0.5 * energy(steady.slice(0, 32)))
  assert.ok(energy(changed.slice(-32)) < 0.01 * energy(steady.slice(-32)))
})

test('Every starting patch renders, keeps the clock and goes quiet on panic', () => {
  for (const [label, entry] of library) {
    const a = host(validate(entry.open().patch), 44100)
    a.post({ type: 'loop', play: true })
    const x = a.run(870)
    assert.ok(
      x.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.92001),
      label
    )
    assert.ok(energy(x) > 0.0000001, label)
    assert.ok(a.info().step >= 1, label)
    a.post({ type: 'panic' })
    assert.equal(energy(a.run(120)), 0)
    assert.equal(a.info().count, 0)
  }
})

test('A zero-direct operator is productive only through its connection. All four links do real work', () => {
  const p = library.get('init').open().patch,
    b = p.parts[0]
  const carrier = b.sources[0]
  const y = addSource(p, b, 'osc', { ratio: 0.52, shape: 0, width: 0 }, carrier, { depth: 84 })
  const wire = wireBetween(b, y, carrier)
  assert.equal(y.level, 0)
  y.on = 0
  const clean = play(p)
  const previous = [clean]
  y.on = 1
  for (let i = 0; i < 4; i++) {
    wire.link = i
    const x = play(p)
    for (const other of previous) assert.ok(error(x, other) > 1e-6, 'audio link ' + i)
    previous.push(x)
    wire.depth = 0
    assert.equal(error(clean, play(p)), 0)
    wire.depth = 84
  }
  wire.to = ''
  assert.equal(error(clean, play(p)), 0)
  y.level = 25
  assert.ok(error(clean, play(p)) > 1e-7)
})

test('Switching source order or sliding a route up the list cannot change the sound', () => {
  const p = library.get('relay').open().patch
  const part = p.parts[0]
  const wire = wireBetween(part, part.sources[1], part.sources[0])
  route(p, 'velocity', wire, 'depth', -80)
  route(p, 'key', wire, 'depth', 93)
  const x = play(p)
  part.sources.reverse()
  p.links.reverse()
  assert.ok(error(x, play(p)) < 1e-13)
})

test('One parameter edit keeps the clock, oscillator phase, attack and unrelated controller values', () => {
  const p = library.get('turn').open().patch
  // Keep the pulse voice sounding when its density changes.
  p.seq.events = []
  addEvent(p, 0, { key: 67, hold: 8 })
  const a = host(p),
    b = host(p)
  for (const h of [a, b]) h.post({ type: 'loop', play: true })
  const unused = p.parts[0].sources[0]
  for (let i = 0; i < 39; i++) {
    a.change(unused, 'detail', unused.detail)
    assert.equal(error(a.run(17), b.run(17)), 0)
    assert.equal(a.info().seq, b.info().seq)
    assert.equal(a.info().age, b.info().age)
  }
  assert.deepEqual(a.events, b.events)
  a.change(unused, 'density', 3)
  assert.ok(error(a.run(90), b.run(90)) > 1e-8)
})

test('Changing the upper-band split moves the echo input without changing dry harmonics', () => {
  const p = library.get('crowded').open().patch
  p.parts = p.parts.slice(0, 1)
  patchClean(p)
  const m = p.parts[0].sources[0]
  const delay = p.bus.at(-1).lanes.find((l) => l.id === p.parts[0].sends[0].to).fx[0]
  m.width = 23
  function variant(split, listen, ms = 420) {
    m.split = split
    const a = host(p)
    if (listen) a.post({ type: 'listen', id: listen, band: 'band' })
    a.on(48)
    return a.run(ms)
  }
  assert.ok(error(variant(6), variant(15)) < 1e-14)
  assert.ok(error(variant(6, m.id), variant(15, m.id)) > 1e-6)
  assert.ok(error(variant(6, delay.id, 840), variant(15, delay.id, 840)) > 1e-7)
  assert.equal(energy(variant(6, delay.id, 420)), 0)
  p.bus.at(-1).on = 0
  assert.ok(error(variant(6, null, 900), variant(15, null, 900)) < 1e-14)
})

test('Listening to a silent operator leaves oscillator, filter and delay state alone', () => {
  const p = library.get('relay').open().patch,
    a = host(p),
    b = host(p)
  const op = p.parts[0].sources[1]
  a.on(39)
  b.on(39)
  a.post({ type: 'listen', id: op.id })
  assert.ok(error(a.run(160), b.run(160)) > 1e-6)
  a.post({ type: 'listen', id: '' })
  assert.equal(error(a.run(490).slice(512), b.run(490).slice(512)), 0)
})

test('A tap across parts returns to the same solo, then the same full mix and tails', () => {
  const p = library.get('crowded').open().patch,
    [glass, halo] = p.parts
  insert(p, null, 'drive', { drive: 8, mix: 60 })
  const live = host(p),
    solo = host(p),
    full = host(p)
  function pass(ms) {
    return [live.run(ms), solo.run(ms), full.run(ms)]
  }
  for (const a of [live, solo, full]) {
    a.on(48)
    a.on(55, 'b')
  }
  pass(510)
  for (const a of [live, solo]) a.post({ type: 'solo', id: glass.id })
  const [one, ref, all] = pass(231)
  assert.equal(error(one, ref), 0)
  assert.ok(error(one, all) > 1e-6)
  live.post({ type: 'listen', id: halo.fx[0].id })
  const [heard, alone] = pass(260)
  assert.ok(energy(heard) > 1e-6)
  assert.ok(error(heard, alone) > 1e-6)
  live.post({ type: 'listen', id: '' })
  const [again, steady] = pass(340)
  assert.equal(error(again.slice(256), steady.slice(256)), 0)
  live.post({ type: 'solo', id: '' })
  for (const a of [live, solo, full]) {
    a.off()
    a.off('b')
  }
  const [back, , uninterrupted] = pass(1320)
  assert.equal(error(back.slice(256), uninterrupted.slice(256)), 0)
})

test('A part tap includes its last insert and stops before the shared chain', () => {
  const p = build('Part out')
  const layer = addPart(p, 'osc', 'Tone', '', { shape: 0 }, { s: 70, pan: -15 })
  insert(p, layer, 'drive', { drive: 15, mix: 100 })
  const expected = play(p, 80)

  addPart(p, 'osc', 'Other')
  insert(p, null, 'drive', { drive: 12, mix: 100 })
  const hear = (id) => {
    const a = host(p)
    a.post({ type: 'listen', id })
    a.on()
    return a.run(80)
  }
  assert.ok(error(expected, hear(layer.amp.id)) > 1e-5)
  assert.ok(error(expected, play(p, 80)) > 1e-5)
  assert.equal(error(expected, hear(layer.id)), 0)
})

test('A pad tap follows both strokes and collects only the parts on that pad', () => {
  const p = build('Pad out', 'Drum')
  const pad = addPad(p, 'Skin', 48)
  const part = addPart(p, 'osc', 'Skin', pad.id)
  addPart(p, 'contact', 'Hand', pad.id)
  p.local[pad.id + 'B'] = { [part.amp.id + '.level']: -18 }
  const other = addPad(p, 'Bell', 50)
  addPart(p, 'osc', 'Bell', other.id)
  const hear = (stroke, id, both = false) => {
    const a = host(p)
    a.post({ type: 'listen', id })
    a.on(pad.key, 'skin', 90, { pad: pad.id, alt: stroke === 'B' })
    if (both) a.on(other.key, 'bell', 90, { pad: other.id })
    return a.run(80)
  }
  const first = hear('A', '')
  const second = hear('B', '')
  assert.ok(error(first, second) > 1e-5)
  assert.ok(error(first, hear('A', '', true)) > 1e-5)
  assert.equal(error(first, hear('A', pad.id, true)), 0)
  assert.equal(error(second, hear('B', pad.id, true)), 0)
})

test('Moving between opposite taps or solos joins at the last sample', () => {
  const p = build('Compare')
  const parts = [0, 50].map((phase) =>
    addPart(p, 'osc', 'Tone', '', { shape: 0, width: 0, phase }, { a: 0.1, s: 100 })
  )
  for (const type of ['listen', 'solo']) {
    const [a, b] = parts.map((m) => ({ type, id: type === 'solo' ? m.id : m.sources[0].id }))
    const live = host(p)
    const ref = host(p)
    live.post(a)
    ref.post(b)
    live.on(45)
    ref.on(45)
    const last = live.run(25).at(-1)
    ref.run(25)

    live.post(b)
    const first = live.run(1)
    const second = live.run(4)
    const steady = ref.run(5)
    assert.ok(Math.abs(steady[0] - last) > 0.2)
    assert.equal(first[0], last)
    assert.ok(Math.abs(second[0] - first.at(-1)) < 0.005)
    assert.deepEqual(second.slice(48), steady.slice(96))
  }
})

test('Changing an unheard stack leaves even the quietest solo and probe tails alone', () => {
  const p = build('Isolation')
  const root = addPart(p, 'osc', 'Root', '', { shape: 0, width: 0 }, { s: 70, r: 80 })
  const other = addPart(p, 'wave', 'Overtones', '', { unison: 3 }, { s: 100, r: 1000 })
  insert(p, root, 'drive')
  for (const monitor of [
    { type: 'solo', id: root.id },
    { type: 'listen', id: root.sources[0].id }
  ]) {
    function tail(width) {
      other.sources[0].stereo = width
      const a = host(p)
      a.post(monitor)
      a.on(38)
      a.run(500)
      a.off()
      return a.run(240)
    }
    const dry = tail(0),
      wide = tail(100)
    assert.ok(energy(dry) > 1e-6)
    assert.equal(
      dry.findIndex((x, i) => x !== wide[i]),
      -1
    )
  }
})

test('Solo retains the selected part’s shared processing and send', () => {
  const p = library.get('crowded').open().patch,
    a = host(p),
    chosen = p.parts[1]
  a.post({ type: 'solo', id: chosen.id })
  for (const b of p.parts) if (b !== chosen) b.on = 0
  const isolated = host(p)
  a.on(52)
  isolated.on(52)
  assert.equal(error(a.run(1300), isolated.run(1300)), 0)
})

test('The short exciter can end while the body rings. Lift waits for key-up', () => {
  const p = library.get('bronze').open().patch
  const [b, , lift] = p.parts
  const a = host(p)
  a.post({ type: 'solo', id: b.id })
  a.on(60)
  a.run(130)
  assert.ok(energy(a.run(200)) > 1e-7)
  const h = host(p)
  h.post({ type: 'solo', id: lift.id })
  h.on(60)
  assert.equal(energy(h.run(600)), 0)
  h.off()
  assert.ok(energy(h.run(90)) > 1e-6)
})

test('The alternate wire onset is local, keeps the main stroke fixed and still follows the intended modulator', () => {
  const p = library.get('kit').open().patch
  const w = p.parts.find((b) => b.name === 'Wires')
  const trigger = (alt, value) => {
    const a = host(p)
    a.post({ type: 'solo', id: w.id })
    if (value != null) a.change(w.amp, 'wait', value, w.pad + 'B')
    a.on(38, 'sn', 112, { pad: w.pad, alt })
    const x = a.run(38)
    return x.findIndex((x) => Math.abs(x) > 1e-7) / 48
  }
  assert.ok(trigger(true) > 22)
  assert.ok(trigger(true, 9) < 10)
  assert.equal(trigger(false), trigger(false, 9))
})

test('A choke cuts the open-hat tail, changing the trigger key leaves the drum tuning alone', () => {
  const p = library.get('kit').open().patch,
    open = p.pads[3],
    closed = p.pads[2]
  for (const stage of p.bus) stage.on = 0
  const a = host(p)
  a.post({ type: 'solo', id: open.id })
  a.on(46, 'a', 118, { pad: open.id })
  assert.ok(energy(a.run(90)) > 1e-7)
  a.on(42, 'b', 98, { pad: closed.id })
  assert.equal(energy(a.run(140).slice(1100)), 0)
  const dry = (key) => {
    const a = host(p)
    a.on(key, 'x', 94, { pad: p.pads[0].id })
    return a.run(230)
  }
  const x = dry(36)
  p.pads[0].key = 55
  assert.equal(error(x, dry(55)), 0)
  p.pads[0].note += 7
  assert.ok(error(x, dry(55)) > 1e-6)
})

test('Heel toe lets Cut stop Sub across MIDI channels and leaves Cut free to ring', () => {
  const p = library.get('heelToe').open().patch
  const sub = p.pads.find((d) => d.name === 'Sub')
  const cut = p.pads.find((d) => d.name === 'Cut')
  p.bus = []
  function tail(first, next) {
    const a = host(p)
    a.post({ type: 'solo', id: first.id })
    a.on(first.key, 'first', 106, { channel: 3 })
    a.run(12)
    if (next) a.on(next.key, 'second', 90, { channel: 6 })
    return a.run(30).slice(384)
  }
  assert.ok(energy(tail(sub)) > 1e-7)
  assert.equal(energy(tail(sub, cut)), 0)
  assert.ok(energy(tail(cut)) > 1e-7)
  assert.deepEqual(tail(cut, sub), tail(cut))

  for (const [first, second] of [
    [sub, cut],
    [cut, sub]
  ]) {
    const a = host(p)
    a.post({ type: 'solo', id: sub.id })
    a.on(first.key, 'first')
    a.on(second.key, 'second')
    assert.equal(energy(a.run(24)), 0)
  }
})

test('A second hand can damp a released drum, even after a live threshold edit', () => {
  const p = build('Hand', 'Drum')
  const head = addPad(p, 'Head', 48, 'Palm', 'Finger', 'Skin')
  const heel = addPad(p, 'Heel', 50, 'Stop', 'Touch', 'Skin')
  head.chokeMode = 'receive'
  heel.chokeMode = 'send'
  const hit = addPart(p, 'contact', 'Strike', head.id, {}, { length: 22, r: 10 })
  insert(p, hit, 'body', { tune: 520, key: 0, decay: 1250, mix: 100 })
  addPart(p, 'contact', 'Press', heel.id)

  function tail(velocity) {
    const a = host(p)
    a.post({ type: 'solo', id: head.id })
    a.on(head.key, 'first', 112)
    a.run(36)
    a.off('first')
    a.change(head, 'cutAt', 96)
    a.run(20)
    if (velocity) a.on(heel.key, 'second', velocity)
    return energy(a.run(48).slice(384))
  }
  const full = tail(0)
  assert.ok(full > 1e-7)
  assert.ok(Math.abs(tail(48) / full - 0.25) < 0.002)
  assert.equal(tail(96), 0)
})

test('A damping gesture bends the ringing body, including while listening to that pad alone', () => {
  const p = build('Grip', 'Drum')
  const receiver = addPad(p, 'Skin', 48, 'Hand', 'Tip', 'Hand')
  const grip = addPad(p, 'Grip', 50, 'Stop', 'Press', 'Hand')
  Object.assign(receiver, { chokeMode: 'receive', cutAt: 96, cutTime: 80 })
  grip.chokeMode = 'send'
  const b = addPart(p, 'contact', 'Head', receiver.id, {}, { length: 12, r: 8 })
  const body = insert(p, b, 'body', { key: 0, tune: 300, decay: 1800, mix: 100 })
  route(p, 'damp', body, 'tune', 12)
  addPart(p, 'contact', 'Hand', grip.id)

  const a = host(p)
  a.post({ type: 'solo', id: receiver.id })
  const pitch = () => a.info().controls[body.id][fields.body.indexOf('tune')]
  a.on(48, 'strike')
  a.run(120)
  a.off('strike')
  a.on(50, 'first', 48)
  a.run(40)
  assert.ok(pitch() > 345 && pitch() < 365)
  a.run(52)
  const half = math.damping(48, receiver.cutAt)
  assert.equal(half, 0.5)
  assert.ok(Math.abs(pitch() - 300 * 2 ** half) < 0.001)
  a.change(receiver, 'cutTime', 16)
  a.on(50, 'second', 48)
  a.run(22)
  assert.ok(Math.abs(pitch() - 300 * 2 ** 0.75) < 0.001)
  a.on(50, 'stop', 96)
  assert.equal(energy(a.run(60).slice(1400)), 0)
})

test('A live edit can renumber choke groups without retargeting the open hat', () => {
  const p = library.get('kit').open().patch
  const [kick, , shut, open] = p.pads
  for (const stage of p.bus) stage.on = 0
  const a = host(p)
  a.post({ type: 'solo', id: open.id })
  a.on(open.key)
  a.run(16)

  kick.choke = 'Other'
  shut.chokeMode = 'send'
  a.post({ type: 'program', patch: p, solo: open.id })
  a.on(kick.key, 'kick')
  assert.ok(energy(a.run(24).slice(-480)) > 1e-7)
  a.on(shut.key, 'shut')
  assert.equal(energy(a.run(24).slice(-480)), 0)
})

test('A repeated hat chokes on its attack. Printed MIDI uses only the reserved channel', () => {
  const p = library.get('kit').open().patch
  const [shut, open] = p.pads.slice(2)
  shut.chokeMode = 'send'
  open.chokeMode = 'receive'
  p.bus.at(-1).on = 0
  p.seq.bpm = 120
  const rule = addMod(p, 'repeat', 'Hat', { length: 2, channel: 2 })
  rule.grid[0].action = 'rest'
  p.parts.find((b) => b.pad === shut.id).rule = rule.id

  function ringing(playback, channel) {
    rule.playback = playback
    const a = host(p)
    a.post({ type: 'solo', id: open.id })
    a.on(open.key, 'open', 113, { channel: 3 })
    a.run(16)
    a.on(shut.key, 'shut', 101, { channel })
    return [112, 42].map((ms) => energy(a.run(ms).slice(-480)) > 1e-7)
  }
  assert.deepEqual(ringing(0, 1), [true, false])
  assert.deepEqual(ringing(0, 2), [true, true])
  assert.deepEqual(ringing(1, 1), [true, true])
  assert.deepEqual(ringing(1, 2), [false, false])
})

test('Simultaneous repeats capture both gates even when only the sender sounds', () => {
  for (const senderFirst of [true, false]) {
    const p = build('Hats', 'Drum')
    const open = addPad(p, 'Open', 46, 'Tip', 'Edge', 'Hat')
    const shut = addPad(p, 'Shut', 42, 'Tip', 'Edge', 'Hat')
    shut.chokeMode = 'send'
    const order = senderFirst ? [shut, open] : [open, shut]
    for (const d of order) {
      const rule = addMod(p, 'repeat', d.name)
      addPart(p, 'osc', d.name, d.id).rule = rule.id
    }

    const a = host(p)
    a.post({ type: 'solo', id: open.id })
    for (const d of order) a.on(d.key, d.id)
    assert.equal(energy(a.run(24)), 0)
    for (const d of order) a.off(d.id)
    a.run(1)

    const hits = a.events.filter((e) => e.type === 'generated')
    const ends = a.events.filter((e) => e.type === 'ended')
    assert.deepEqual(
      hits.map((e) => e.pad),
      order.map((d) => d.id)
    )
    assert.deepEqual(
      ends.map((e) => e.gate),
      hits.map((e) => e.gate)
    )
  }
})

test('A held sample travels with an event. A fresh strike takes the new value', () => {
  const p = library.get('turn').open().patch
  const scan = p.mods.find((m) => m.name === 'Ripple'),
    e = p.seq.events[0]
  e.holds[scan.id] = 0.721
  const a = host(p)
  a.post({ type: 'loop', play: true })
  a.run(50)
  assert.equal(a.info().x[scan.id], 0.721)
  a.change(scan, 'phase', 42)
  a.run(40)
  assert.equal(a.info().x[scan.id], 0.721)
  a.run(326)
  assert.ok(Math.abs(a.info().x[scan.id] - 0.721) > 0.1)
  e.step = 6
  scan.rate = 0.115
  p.seq.bpm = 126
  const b = host(p)
  b.post({ type: 'loop', play: true })
  b.run(740)
  assert.equal(b.info().x[scan.id], 0.721)
  const c = host(p)
  c.on(36, 'preview', 99, { preview: e.id })
  c.run(80)
  assert.equal(c.info().x[scan.id], 0.721)
})

test('audition uses the edited step gate, including a stroke that sounds on key-up', () => {
  for (const device of ['Voice', 'Drum']) {
    const p = build('Touch', device)
    const pad = device === 'Drum' ? addPad(p, 'Brush', 42).id : ''
    p.seq.bpm = 113
    const part = addPart(p, 'osc', 'Tone', pad, { shape: 0 }, { s: 100, length: 0, r: 12 })
    const e = addEvent(p, 0, { key: 42, v: 83, pad, alt: !!pad })
    if (pad) p.local[pad + 'B'] = { [part.amp.id + '.gate']: 1, [part.amp.id + '.length']: 52 }

    const loop = host(p)
    const solo = host(p)
    for (const a of [loop, solo]) a.change(e, 'hold', 3.7)
    loop.post({ type: 'loop', play: true })
    solo.on(e.key, 'preview', e.v, { pad, alt: e.alt, preview: e.id })

    // the gate ends around 491 ms. both attacks and the final release must match.
    const sound = solo.run(700)
    assert.equal(error(sound, loop.run(700)), 0)
    assert.ok(energy(sound.subarray(450 * 48, 540 * 48)) > 1e-5)
    assert.equal(energy(sound.subarray(620 * 48)), 0)
  }
})

test('an input touching a pattern gate starts fresh with or without a Repeat', () => {
  const p = library.get('init').open().patch
  p.main.mode = 2
  p.seq.bpm = 120
  p.seq.events = []
  const e = addEvent(p, 0, { key: 48, hold: 1, v: 100 })

  // one step is exactly 6000 frames. only the early finger overlaps it.
  function press(frame, preview = false) {
    const a = host(p)
    if (preview) a.on(e.key, 'preview', e.v, { preview: e.id })
    else a.post({ type: 'loop', play: true })
    a.run(frame / 48)
    a.on(60)
    a.run(1)
    return a.info()
  }

  for (const repeat of [false, true]) {
    if (repeat) addMod(p, 'repeat', 'Idle', { on: 0 })
    assert.ok(press(5999).age > 125)
    const fresh = press(6000)
    assert.equal(fresh.age, 1)
    assert.equal(fresh.pitch, 60)
    assert.equal(press(6000, true).age, 1)
    assert.equal(press(6001).age, 1)
  }
})

test('Stopping a pattern releases its notes and preserves a held key, including legato', () => {
  for (const mode of [0, 1, 2]) {
    const p = library.get('init').open().patch
    p.main.mode = mode
    p.seq.events = []
    p.parts[0].amp.r = 30
    addEvent(p, 0, { key: 61, hold: 8, v: 106 })
    const a = host(p)
    a.on(48)
    a.post({ type: 'loop', play: true })
    a.run(100)
    assert.equal(a.info().key, 61)
    a.post({ type: 'loop', play: false })
    assert.ok(energy(a.run(220)) > 1e-6)
    const now = a.info()
    assert.equal(now.count, 1)
    assert.equal(now.key, 48)
    assert.equal(now.gate, null)
    assert.equal(now.playing, false)
    a.off()
    a.run(250)
    assert.equal(a.info().count, 0)
  }
})

test('Stopping the pattern lets releases ring. Panic clears everything immediately', () => {
  const a = host(library.get('crowded').open().patch)
  a.post({ type: 'loop', play: true })
  a.run(280)
  a.post({ type: 'loop', play: false })
  assert.ok(energy(a.run(400)) > 1e-6)
  assert.equal(a.info().gate, 280)
  a.post({ type: 'panic' })
  assert.equal(energy(a.run(100)), 0)
})

test('same-key damping shortens a ringing tail without shortening a neighbouring key', () => {
  const p = build('Re-strike')
  addPart(p, 'osc', 'Body', '', { shape: 0 }, { s: 100, r: 1200 })
  delete p.main.restrike
  assert.equal(media.open(p).patch.main.restrike, 0)
  for (const sr of [44100, 48000, 96000]) {
    const player = host(p, sr)
    player.on(48)
    player.on(55, 'b')
    player.run(40)
    player.off()
    player.change(p.main, 'restrike', 30)
    player.on(48, 'c')
    player.run(26)
    assert.equal(player.info().count, 3)
    player.run(6)
    assert.equal(player.info().count, 2)
    player.change(p.main, 'restrike', 0)
    player.on(48, 'd')
    player.run(32)
    assert.equal(player.info().count, 3)
  }
})

test('Legato borrows the current envelope and glides only across overlaps. Mono retriggers', () => {
  const p = library.get('init').open().patch
  p.main.mode = 2
  p.main.glide = 120
  const a = host(p)
  a.on(48)
  a.run(210)
  a.on(60, 'b')
  a.run(60)
  assert.equal(a.info().count, 1)
  assert.equal(a.info().pitch, 54)
  assert.equal(a.info().age, 270)
  a.run(100)
  a.off('b')
  a.run(60)
  assert.equal(a.info().pitch, 54)
  a.off()
  a.run(250)
  a.on(64)
  a.run(40)
  assert.equal(a.info().age, 40)
  assert.equal(a.info().pitch, 64)
  p.main.mode = 1
  const b = host(p)
  b.on(48)
  b.run(210)
  b.on(60, 'b')
  b.run(60)
  assert.equal(b.info().pitch, 54)
  assert.equal(b.info().age, 60)
})

test('the Keys curve follows the sounding pitch through a legato fifth', () => {
  const p = library.get('init').open().patch
  Object.assign(p.main, { mode: 2, glide: 280, glideSnap: 100 })
  const a = host(p)
  a.on(48)
  a.run(20)
  a.on(55, 'b')
  for (let time = 10; time <= 280; time += 10) {
    a.run(10)
    assert.equal(a.info().pitch, 48 + math.glideKey(time / 280, 7, 100))
  }
  assert.equal(a.info().age, 300)
})

test('Bipolar sources invert around zero. Unipolar ones invert around the middle', () => {
  const { response } = math
  assert.equal(response({ scale: 2 }, -0.5, 1, true), 0.5)
  assert.equal(response({ scale: 2 }, 0.25), 0.75)
  assert.equal(response({ scale: 1 }, 0.25), -0.5)
  assert.equal(response({ scale: 1 }, -0.5, 1, true), 0.25)
  assert.equal(response({ scale: 3 }, 0.25), 0.5)
  assert.equal(response({ scale: 3 }, -0.5, 1, true), 0.75)
})

test('Busy engine changes under a held chord stay finite and preserve the transport', () => {
  const p = library.get('crowded').open().patch,
    a = host(p)
  a.post({ type: 'loop', play: true })
  a.run(100)
  for (const kind of ['osc', 'table', 'pulse', 'noise', 'wave']) {
    replace(p, p.parts[0].sources[0], kind)
    a.post({ type: 'program', patch: validate(copy(p)) })
    const now = a.info()
    const x = a.run(115)
    assert.ok(x.every(Number.isFinite))
    assert.ok(a.info().seq > now.seq && energy(x) > 1e-6)
  }
})

test('earlier amp and envelope shapes keep their shared and per-stroke release bends', () => {
  const p = library.get('emptyKit').open().patch
  const { amp, pad } = p.parts[0]
  const env = addMod(p, 'env', 'Motion')
  for (const m of [amp, env]) {
    delete m.attackBend
    delete m.ease
    delete m.releaseBend
  }
  amp.curve = -47
  env.curve = 14
  p.local[pad + 'B'] = { [amp.id + '.curve']: -13 }
  const opened = media.open(p).patch
  assert.equal(opened.parts[0].amp.releaseBend, -47)
  assert.equal(opened.parts[0].amp.attackBend, 0)
  assert.equal(opened.mods.at(-1).releaseBend, -8)
  assert.equal(opened.local[pad + 'B'][amp.id + '.releaseBend'], -13)
  const shape = { attackBend: -24, ease: 64, releaseBend: 36 }
  Object.assign(opened.parts[0].amp, shape)
  const next = media.open(opened).patch
  assert.deepEqual(next.parts[0].amp, opened.parts[0].amp)
})

test('Releasing a key before a zero-sustain decay ends still permits the full release', () => {
  const p = library.get('init').open().patch,
    b = p.parts[0]
  Object.assign(b.amp, { a: 1, d: 100, s: 0, r: 500, curve: 0 })
  const a = host(p)
  a.on()
  a.run(20)
  a.off()
  a.run(130)
  assert.ok(energy(a.run(40)) > 1e-5)
  a.run(500)
  assert.equal(a.info().count, 0)
})

test('Changing drawn material on an alternate stroke never changes the main stroke', () => {
  for (const kind of Object.keys(shapes)) {
    if (!partTypes.has(kind)) continue
    const p = library.get('emptyKit').open().patch,
      b = p.parts[0]
    const node = kind === 'body' ? insert(p, b, kind) : addSource(p, b, kind)
    const s = new Session(p)
    const play = (alt) => {
      const a = host(s.p)
      a.on(41, 'head', 99, { pad: s.pad, alt })
      return a.run(210)
    }
    const first = play(false)
    s.select(s.pad, 'B')
    s.reshape(s.byId.get(node.id), (points) => {
      if (kind === 'field') for (const f of points) f.bands.fill(0)
      if (kind === 'contact') for (const tap of points) tap.level = 0
      if (kind === 'wave') for (const f of points) f.fill(0)
      if (kind === 'table') {
        for (const row of points.rows)
          for (const frame of row.frames) frame.samples = frame.samples.map(() => 0)
      }
      if (kind === 'body') points.levels.fill(0)
      if (kind === 'bank') points.points[0].levels.fill(0)
      if (kind === 'take') points.id = 'deep'
    })
    assert.equal(error(play(false), first), 0)
    assert.ok(error(play(true), first) > 1e-7)
  }
})

test('A drawn strike changes the next preview without replacing or retiming a held note', () => {
  const p = library.get('turn').open().patch
  const scan = p.mods.find((m) => m.name === 'Ripple')
  const event = p.seq.events[0]
  event.holds[scan.id] = 0.17
  const player = host(p)
  const hit = (id) => player.on(48, id, 90, { preview: event.id })
  hit('first')
  player.run(23)
  player.change(event, 'holds', { [scan.id]: -0.875 })
  player.run(9)
  assert.equal(player.info().age, 32)
  assert.equal(player.info().x[scan.id], 0.17)

  hit('next')
  player.run(12)
  assert.equal(player.info().x[scan.id], -0.875)
  player.change(event, 'holds', {})
  hit('free')
  player.run(12)
  assert.notEqual(player.info().x[scan.id], -0.875)
})

test('A rejected drawing can grow wasm memory without interrupting the ongoing note', () => {
  const { patch } = library.get('undertow').open()
  const bank = patch.parts[0].sources[0]
  const player = host(patch)
  const reference = host(patch)
  for (const instrument of [player, reference]) {
    instrument.on()
    instrument.run(105)
  }

  assert.throws(() => player.change(bank, 'partials', 'x'.repeat(2 ** 21)), /Invalid drawing/)
  const next = player.run(67)
  assert.ok(energy(next) > 0)
  assert.deepEqual(next, reference.run(67))
  assert.equal(player.info().count, 1)
})

test('A project seek moves Beat modulation without restarting keys or free motion', () => {
  function afterSeek(mode, jump) {
    const p = library.get('undertow').open().patch
    const lfo = p.mods.find((m) => m.kind === 'lfo')
    lfo.clock = mode
    const a = host(p)
    a.post({ type: 'transport', beat: -0.5, bpm: 120, playing: true })
    a.on(32)
    a.run(170)
    const held = a.info()
    if (jump) a.post({ type: 'transport', beat: 2.25, bpm: 93, playing: true })
    const x = a.run(110)
    assert.equal(a.info().count, 1)
    assert.ok(a.info().age > held.age)
    return x
  }

  for (const mode of [0, 1, 2]) assert.deepEqual(afterSeek(mode, true), afterSeek(mode, false))
  assert.ok(error(afterSeek(3, true), afterSeek(3, false)) > 1e-8)
})

test('The same velocity curve and floor drive the graph, a key and a pad', () => {
  for (const device of ['Voice', 'Drum']) {
    const p = build('Dynamics', device)
    const pad = device === 'Drum' ? addPad(p, 'Kick', 36).id : ''
    addPart(p, 'osc', 'Body', pad, { shape: 0, width: 0 })
    const rms = (velocity) =>
      Math.sqrt(energy(renderNote(p, { frames: 4096, keys: [36], pad, velocity })))
    const full = rms(127)
    assert.ok(full > 0)
    for (const floor of [0, 11.5, 100]) {
      p.main.floor = floor
      for (const v of [1, 4, 33, 101, 127]) {
        const expected = math.touch(v / 127, p.main.velocity, floor)
        assert.ok(Math.abs(rms(v) / full - expected) < 1e-7)
      }
    }
    delete p.main.floor
    assert.equal(media.open(p).patch.main.floor, 11.5)
  }
})

test('Song modulation follows seconds even on a negative count-in or a tempo change', () => {
  const clock = (mode, seconds, bpm) => {
    const patch = library.get('undertow').open().patch
    const lfo = patch.mods.find((m) => m.kind === 'lfo')
    lfo.clock = mode
    const a = host(patch)
    a.post({ type: 'transport', beat: 3, seconds, bpm, playing: true })
    a.on(32)
    const x = a.run(177)
    const i = a.info()
    const cursor = i.cursor[lfo.id]
    assert.ok(cursor >= 0 && cursor < 1)
    assert.ok(Math.abs(math.lfo(lfo, cursor) - i.x[lfo.id]) < 1e-7)
    return x
  }
  const sample = clock(4, 24.075, 120)
  assert.deepEqual(sample, clock(4, 24.075, 92))
  assert.ok(error(sample, clock(4, -0.25, 120)) > 1e-8)
  assert.deepEqual(clock(3, 2, 120), clock(3, 15, 120))
  assert.deepEqual(clock(0, -1, 80), clock(0, 13, 150))
})

test('A part envelope follows a delayed hit and a key-up hit, including the release of a tiny key press', () => {
  const p = build('Flick')
  const b = addPart(p, 'osc', 'Stick', '', { shape: 0 }, { length: 70, a: 0.3, d: 52, s: 0 })
  const env = addMod(p, 'env', 'Bend', { clock: 1, a: 1, d: 16, s: 0, r: 10 })
  const filter = insert(p, b, 'filter', { cut: 620 })
  route(p, env, b.sources[0], 'pitch', 11)
  route(p, env, filter, 'cut', 24)
  route(p, 'velocity', b.amp, 'level', 6, env)
  const render = (gate, delay) => {
    b.amp.wait = delay
    const frame = 48 * (delay + (b.amp.gate ? gate : 0))
    const out = renderNote(p, { keys: [64], gate: gate * 48, frames: frame + 4800 })
    assert.ok(out.subarray(0, frame).every((v) => v === 0))
    return out.subarray(frame)
  }

  const hit = render(4, 0)
  assert.ok(hit.some((v) => Math.abs(v) > 0.1))
  assert.deepEqual(render(4, 32), hit)
  b.amp.gate = 1
  assert.deepEqual(render(4, 32), hit)
  assert.deepEqual(render(80, 16), hit)
  env.clock = 0
  assert.ok(render(4, 32).some((x, i) => Math.abs(x - hit[i]) > 0.1))
})

test('An answer can last twice as long without moving the flam or stretching the lead', () => {
  const { patch } = library.get('ghosts').open()
  const pad = patch.pads.find((p) => p.name === 'Flam')
  const [lead, answer] = patch.parts.filter((p) => p.pad === pad.id)
  answer.amp.wait = 20.6
  patch.mods.find((m) => m.name === 'Hand').value = 0
  const strike = (alt) => {
    const s = host(patch)
    s.on(pad.note, 'hit', 96, { pad: pad.id, alt })
    return s
  }
  const bent = (s, part) => s.info().controls[part.sources[0].id][fields.bank.indexOf('pitch')]
  const original = strike(false)
  original.run(8)
  const pitch = bent(original, lead)
  original.run(20.6)
  const at = original.info().cursor

  patch.local[pad.id + 'A'] = { [answer.amp.id + '.duration']: 200 }
  const slow = strike(false)
  slow.run(8)
  assert.equal(bent(slow, lead), pitch)
  slow.run(12)
  assert.ok(!slow.info().parts.includes(answer.id))
  slow.run(16.6)
  assert.ok(bent(slow, answer) > 1)
  for (const m of answer.sources) {
    // Contact cursors are in milliseconds, the other two are fractions of a scan.
    const tolerance = m.kind === 'contact' ? 1000 / 48000 : 0.001
    assert.ok(Math.abs(slow.info().cursor[m.id] - at[m.id]) < tolerance)
  }
  assert.equal(slow.info().timing[answer.id].gate, 1020.6)

  const other = strike(true)
  other.run(36.6)
  assert.equal(other.info().timing[answer.id].gate, 520.6)
})

test('One macro stretches pitch and spectral scans together on the next strike', () => {
  const { other: patch } = library.get('crosswind').open()
  const size = addMod(patch, 'macro', 'Size', { value: 0 })
  const pitch = patch.mods.find((m) => m.kind === 'env')
  pitch.clock = 1
  const durations = patch.parts.map((b) => route(patch, size, b.amp, 'duration', 100))

  const { patch: saved } = media.open(media.pack(patch))
  const sound = host(saved)
  sound.on()
  sound.run(50)
  sound.change(size, 'value', 100)
  sound.run(50)
  const first = sound.info()
  sound.off()
  sound.on()
  sound.run(200)
  const second = sound.info()
  // changing the macro must not attribute its new value to an old strike.
  for (const link of durations) {
    assert.equal(first.contributions[link.id], 0)
    assert.equal(second.contributions[link.id], 100)
  }
  for (const b of patch.parts) {
    const id = b.sources[0].id
    assert.equal(first.controls[b.amp.id][fields.amp.indexOf('duration')], 100)
    assert.equal(second.controls[b.amp.id][fields.amp.indexOf('duration')], 200)
    assert.ok(Math.abs(first.cursor[id] - second.cursor[id]) < 1e-5)
    if (b.sources[0].kind === 'bank') {
      const port = fields.bank.indexOf('pitch')
      assert.ok(Math.abs(first.controls[id][port] - second.controls[id][port]) < 0.04)
    }
  }
})

test('Duration carries strike amounts by route across an edit before the part starts', () => {
  const p = build('Offset')
  const part = addPart(p, 'osc', 'Answer', '', {}, { wait: 12 })
  const size = addMod(p, 'macro', 'Size', { value: 50 })
  const stretch = route(p, size, part.amp, 'duration', 100, 'wheel')
  const shorten = route(p, 'velocity', part.amp, 'duration', -40)
  const sound = host(p)
  sound.post({ type: 'wheel', value: 0.5 })
  sound.on(48, 'first', 127)
  sound.run(4)

  size.value = 100
  shorten.on = 0
  p.links.reverse()
  const added = route(p, 'pressure', part.amp, 'duration', -20)
  sound.post({ type: 'program', patch: p, restart: false })
  sound.post({ type: 'wheel', value: 1 })
  sound.post({ type: 'pressure', value: 0.5 })
  sound.run(20)

  const duration = fields.amp.indexOf('duration')
  const first = sound.info()
  assert.equal(first.controls[part.amp.id][duration], 85)
  assert.deepEqual(first.contributions, { [stretch.id]: 25, [shorten.id]: -40 })
  assert.deepEqual(sound.info().contributions, first.contributions)

  sound.on(55, 'second', 127)
  sound.run(20)
  const second = sound.info()
  assert.equal(second.controls[part.amp.id][duration], 190)
  assert.deepEqual(second.contributions, { [stretch.id]: 100, [shorten.id]: 0, [added.id]: -10 })
})

test('A pending part keeps its captured duration through edits. Loops keep their rate', () => {
  const p = build('Reply')
  const b = addPart(p, 'field', 'Air', '', { time: 100 }, { wait: 20, length: 80, duration: 200 })
  const loop = addSource(p, b, 'bank', { time: 100, clock: 1 })
  const s = host(p)
  s.on()
  s.run(10)
  s.change(b.amp, 'duration', 50)
  b.amp.duration = 50
  insert(p, b, 'filter')
  s.post({ type: 'program', patch: p })
  s.run(60)
  const { controls, timing, cursor } = s.info()
  assert.equal(controls[b.amp.id][fields.amp.indexOf('duration')], 200)
  assert.equal(timing[b.id].gate, math.gate(80, 0, 0, 20, 200))
  assert.ok(Math.abs(cursor[b.sources[0].id] - 0.25) < 1e-5)
  assert.ok(Math.abs(cursor[loop.id] - 0.5) < 1e-5)
})

test('Cutoff routes retain signed depth through Via, clipping and stroke overrides', () => {
  const p = build('Accent', 'Drum')
  const pad = addPad(p, 'Rim', 48)
  const part = addPart(p, 'osc', 'Hit', pad.id)
  const filter = insert(p, part, 'filter', { cut: 10000 })
  const accent = route(p, 'velocity', filter, 'cut', 36, 'pressure')
  const shade = route(p, 'wheel', filter, 'cut', -12)
  p.local[pad.id + 'B'] = { [accent.id + '.amount']: -24, [shade.id + '.on']: 0 }

  const sound = host(p)
  sound.post({ type: 'pressure', value: 0.5 })
  sound.post({ type: 'wheel', value: 0.25 })
  const cut = fields.filter.indexOf('cut')
  function hit(alt) {
    sound.on(pad.key, alt ? 'ghost' : 'rim', 127, { pad: pad.id, alt })
    sound.run(4)
    return sound.info()
  }

  const main = hit(false)
  assert.deepEqual(main.contributions, { [accent.id]: 18, [shade.id]: -3 })
  assert.equal(main.controls[filter.id][cut], 20000)
  const ghost = hit(true)
  assert.deepEqual(ghost.contributions, { [accent.id]: -12, [shade.id]: 0 })
  assert.equal(ghost.controls[filter.id][cut], 5000)
})

test('Metered values follow each part, including a change of clock on a shared envelope', () => {
  const p = build('Flam')
  const hit = addPart(p, 'osc', 'Lead', '', {}, { length: 100 })
  const second = addPart(p, 'osc', 'Answer', '', {}, { length: 100, wait: 28 })
  const movement = addMod(p, 'env', 'Pressure', { a: 4, d: 12, s: 0, r: 7, clock: 1 })
  const [first, late] = p.parts.map((layer) => route(p, movement, layer.sources[0], 'pitch', 12))

  const sound = host(p)
  const pitch = (layer, status) =>
    status.controls[layer.sources[0].id]?.[fields.osc.indexOf('pitch')]
  sound.on()
  sound.run(4)
  let msg = sound.info()
  assert.ok(pitch(hit, msg) > 8)
  assert.equal(pitch(second, msg), undefined)
  assert.equal(msg.contributions[first.id], pitch(hit, msg))
  assert.equal(msg.contributions[late.id], undefined)
  sound.off()
  sound.run(28)
  msg = sound.info()
  assert.equal(pitch(hit, msg), 0)
  assert.ok(pitch(second, msg) > 8)
  assert.equal(msg.contributions[first.id], 0)
  assert.equal(msg.contributions[late.id], pitch(second, msg))
  assert.equal(msg.timing[hit.id].gate, 100)
  assert.equal(msg.timing[second.id].gate, 128)

  sound.change(movement, 'clock', 0)
  sound.run(1)
  assert.equal(pitch(second, sound.info()), 0)
})

test('Shared targets can follow the last, newest held or strongest sounding note per route', () => {
  const p = build('Chord')
  const layer = addPart(p, 'osc', 'Lead', '', {}, { s: 100, r: 100 })
  const delay = insert(p, null, 'echo', { level: -12 })
  const depth = route(p, 'velocity', delay, 'level', -12)
  route(p, 'velocity', layer.amp, 'pan', 100)

  const sound = host(p)
  function monitor(level, pan) {
    sound.run(4)
    const { controls, contributions } = sound.info()
    const value = (m, key) => controls[m.id]?.[fields[m.kind].indexOf(key)]
    assert.ok(Math.abs(contributions[depth.id] - (level - delay.level)) < 1e-5)
    assert.ok(Math.abs(value(delay, 'level') - level) < 1e-5, value(delay, 'level') + ' dB')
    if (pan !== undefined) assert.ok(Math.abs(value(layer.amp, 'pan') - pan) < 1e-5)
  }
  sound.on(48, 'bass', 63)
  sound.on(60, 'lead', 127)
  monitor(-24, 100)
  sound.off('lead')
  sound.change(depth, 'follow', 1)
  monitor(-12 - (12 * 63) / 127, 100)
  sound.change(depth, 'follow', 2)
  monitor(-24, 100)

  sound.run(120)
  monitor(-12 - (12 * 63) / 127, (100 * 63) / 127)
  sound.off('bass')
  sound.change(depth, 'follow', 1)
  monitor(-12)
  sound.run(120)
  sound.change(depth, 'follow', 2)
  monitor(-12)
  sound.change(depth, 'follow', 0)
  monitor(-24)
})

test('A ringing echo responds to a macro after the last key has finished', () => {
  const p = build('After')
  addPart(p, 'osc', 'Tap', '', {}, { a: 1, d: 30, s: 0 })
  const delay = insert(p, null, 'echo', { mix: 100, time: 130, spread: 0, feedback: 0, level: 0 })
  const level = addMod(p, 'macro', 'Duck', { value: 0 })
  route(p, level, delay, 'level', -20)

  function play(hushed) {
    const sound = host(p)
    sound.on()
    sound.run(60)
    assert.equal(sound.info().count, 0)
    if (hushed) sound.change(level, 'value', 100)
    return sound.run(135)
  }
  const full = energy(play(false))
  assert.ok(full > 1e-5)
  assert.ok(Math.abs(10 * Math.log10(energy(play(true)) / full) + 20) < 0.05)
})

test('A tail follows the same captured controller after a structural edit', () => {
  const p = build('Held')
  addPart(p, 'osc', 'Tap', '', {}, { a: 1, d: 35, s: 0 })
  const key = addMod(p, 'lfo', 'Strike', { clock: 2, phase: 25 })
  addMod(p, 'macro', 'Extra', { value: 0 })
  const delay = insert(p, null, 'echo')
  route(p, key, delay, 'level', -12)

  const sound = host(p)
  sound.on()
  sound.run(60)
  const echo = () => sound.info().controls[delay.id][fields.echo.indexOf('level')]
  const old = echo()
  assert.ok(Math.abs(old - delay.level) > 6)
  p.mods.reverse()
  sound.post({ type: 'program', patch: p, restart: false })
  sound.run(4)
  assert.equal(echo(), old)
})

test('A ringing return keeps moving with a global LFO and stops with a keyed LFO', () => {
  function variation(clock) {
    const p = build('Orbit')
    addPart(p, 'osc', 'Tap', '', {}, { a: 1, d: 25, s: 0 })
    const phase = addMod(p, 'lfo', 'Sway', { clock, rate: 2 })
    const delay = insert(p, null, 'echo')
    route(p, phase, delay, 'level', -6)
    const sound = host(p)
    sound.on()
    const value = () => {
      sound.run(125)
      assert.equal(sound.info().count, 0)
      return sound.info().controls[delay.id][fields.echo.indexOf('level')]
    }
    return Math.abs(value() - value())
  }
  assert.ok(variation(0) > 5)
  assert.equal(variation(1), 0)
})

test('Wheel and pressure stay independent between notes', () => {
  const p = build('Felt')
  const part = addPart(p)
  route(p, 'wheel', part.amp, 'pan', 56)
  const sound = host(p)
  sound.post({ type: 'pressure', value: 0.1 })
  sound.post({ type: 'wheel', value: 0.875 })
  assert.deepEqual(sound.info().x, { wheel: 0.875, pressure: 0.1 })
  sound.on(49, 'a', 88)
  sound.run(2)
  assert.equal(sound.info().controls[part.amp.id][fields.amp.indexOf('pan')], 49)
  sound.post({ type: 'wheel', value: 0.125 })
  sound.run(2)
  assert.equal(sound.info().controls[part.amp.id][fields.amp.indexOf('pan')], 7)
  assert.equal(sound.info().x.pressure, 0.1)
})

test('One finger moves only its note, directly or through a pressure curve', () => {
  for (const mapped of [false, true]) {
    const p = build('Split keys')
    const source = mapped ? addMod(p, 'map', 'Touch', { input: 2, curve: 36 }) : 'pressure'
    const low = addPart(p, 'osc', 'Left', '', {}, { pan: -100 })
    const high = addPart(p, 'osc', 'Right', '', {}, { pan: 100 })
    low.keyHigh = 59
    high.keyLow = 60
    for (const part of p.parts) route(p, source, part.amp, 'level', -24)

    function play(change) {
      const a = engine(48000)
      a.message({ type: 'program', patch: p, restart: true })
      a.message({ type: 'on', id: 'a', key: 48, v: 98 })
      a.message({ type: 'on', id: 'b', key: 67, v: 98 })
      const l = new Float32Array(4096),
        r = l.slice()
      a.render(l, r)
      if (change) a.message({ type: change, id: 'b', value: 0.875 })
      a.render(l, r)
      return { l, r, info: a.info() }
    }

    const base = play()
    const finger = play('keyPressure')
    const channel = play('pressure')
    assert.ok(energy(finger.r) < energy(base.r) / 4)
    assert.ok(energy(channel.l) < energy(base.l) / 4)
    assert.deepEqual(finger.l, base.l)
    assert.deepEqual(finger.r, channel.r)
    assert.equal(finger.info.notePressure, 0.875)
    assert.equal(finger.info.x.pressure, 0)
    if (mapped) assert.equal(finger.info.x[source.id], channel.info.x[source.id])
  }
})

test('Tuning one of two strikes at the same pitch leaves its neighbour unchanged', () => {
  for (const device of ['Voice', 'Drum']) {
    const p = build('Split hands', device)
    const pad = device === 'Drum' ? addPad(p, 'Head', 42) : null
    const key = pad?.key ?? 60
    p.main.tune = -3
    addPart(p, 'osc', 'Left', pad?.id ?? '', {}, { pan: -100 }).velHigh = 80
    addPart(p, 'osc', 'Right', pad?.id ?? '', {}, { pan: 100 }).velLow = 81

    function strike(bend, tuning) {
      const a = engine(48000)
      a.message({ type: 'program', patch: p, restart: true })
      a.message({ type: 'on', id: 'a', key, v: 64 })
      a.message({ type: 'on', id: 'b', key, v: 96 })
      const l = new Float32Array(2048),
        r = l.slice()
      a.render(l, r)
      a.message({ type: 'bend', value: bend })
      a.message({ type: 'keyTuning', id: 'b', value: tuning })
      a.render(l, r)
      return { l, r, pitch: a.info().pitch }
    }

    const base = strike(0.75, 0)
    const shifted = strike(0.75, 1.25)
    assert.equal(shifted.pitch, (pad?.note ?? 60) - 1)
    assert.ok(energy(base.l) > 1e-5)
    assert.deepEqual(shifted.l, base.l)
    assert.ok(error(shifted.r, base.r) > 1e-5)
    assert.deepEqual(shifted.r, strike(2, 0).r)
  }
})

test('Explicit zero overrides pressure until reset or a fresh key', () => {
  const p = build('Aftertouch')
  addPart(p)
  const sound = host(p)
  const check = (expected) => {
    sound.run(4)
    assert.equal(sound.info().notePressure, expected)
    assert.equal(sound.info().x.pressure, 0.625)
  }
  sound.post({ type: 'pressure', value: 0.625 })
  check(undefined)
  sound.on()
  check(0.625)
  sound.post({ type: 'keyPressure', id: 'a', value: 0 })
  check(0)
  sound.post({ type: 'keyPressure', id: 'a', value: null })
  check(0.625)
  sound.post({ type: 'keyPressure', id: 'a', value: 0.25 })
  sound.off()
  sound.post({ type: 'keyPressure', id: 'a', value: 1 })
  check(0.25)
  sound.on()
  check(0.625)
})

test('The map graph and the played notes agree on bends, crossed ends and thresholds', () => {
  const p = build('Grip')
  const part = addPart(p)
  const source = addMod(p, 'map')
  route(p, source, part.amp, 'pan', 84)
  const sound = host(p)

  for (const [input, start, end, curve] of [
    [0, 63, 70, 0],
    [1, 70, 63, -38],
    [1, 68, 68, 0],
    [2, 60, 70, 48],
    [3, 64, 100, -20]
  ]) {
    const settings = { input, start, end, curve }
    for (const [k, v] of Object.entries(settings)) sound.change(source, k, v)
    for (const x of [24, 62, 63, 66, 67, 68, 70, 71, 120]) {
      const expected = math.mapValue(settings, x)
      if (start === end) assert.equal(expected, +(x >= start))
      if (x === 66 && input === 0) assert.equal(expected, 3 / 7)

      sound.post({ type: 'pressure', value: input === 2 ? x / 127 : 0 })
      sound.post({ type: 'wheel', value: input === 3 ? x / 127 : 0 })
      sound.on(input === 0 ? x : 52, 'note', input === 1 ? x : 100)
      sound.run(2)
      const info = sound.info()
      assert.ok(Math.abs(info.x[source.id] - expected) < 1e-5)
      const pan = info.controls[part.amp.id][fields.amp.indexOf('pan')]
      assert.ok(Math.abs(pan - 84 * expected) < 1e-4)
      sound.off('note')
    }
  }
})

test('a live phrase can replace future notes and locks without disturbing the sounding note', () => {
  const p = library.get('turn').open().patch
  const scan = p.mods.find((m) => m.name === 'Ripple')
  p.seq.bpm = 120
  p.seq.swing = 0
  p.seq.events = []
  addEvent(p, 0, { hold: 4, holds: { [scan.id]: 0.44 } })

  // compare with the same performance arranged before playback. adding a
  // new onset splits the modulation interval immediately preceding it.
  const planned = copy(p)
  addEvent(planned, 2, { key: 63, holds: { [scan.id]: -0.4 } })
  const a = host(p)
  const b = host(planned)
  for (const h of [a, b]) h.post({ type: 'loop', play: true })
  assert.deepEqual(a.run(29), b.run(29))

  p.seq.events = []
  const added = addEvent(p, 2)
  a.post({ type: 'phrase', patch: p })
  a.change(added, 'key', 63)
  a.change(added, 'holds', { [scan.id]: -0.4 })
  assert.deepEqual(a.run(221), b.run(221))
  assert.equal(a.info().x[scan.id], 0.44)
  assert.deepEqual(a.run(40), b.run(40))
  assert.equal(a.info().key, 63)
  assert.equal(a.info().x[scan.id], -0.4)

  const bad = copy(p)
  bad.seq.events[0].pad = 'n77'
  assert.throws(() => a.post({ type: 'phrase', patch: bad }), /Invalid phrase/)
  a.change(added, 'v', 99)
  assert.deepEqual(a.run(100), b.run(100))
})

test('changing the preview phrase fades old automatic voices and preserves live keys', () => {
  const { patch, other } = library.get('ripple').open()
  const a = host(patch)
  a.on(54, 'held')
  a.post({ type: 'loop', play: true })
  a.run(650)
  assert.equal(a.info().count, 7)
  a.post({ type: 'program', patch: other })
  a.post({ type: 'loop', play: true })
  a.run(25)
  assert.equal(a.info().count, 4)
  assert.equal(a.info().step, 0)
  a.post({ type: 'loop', play: false })
  a.run(190)
  assert.equal(a.info().count, 1)
  assert.equal(a.info().key, 54)
})
