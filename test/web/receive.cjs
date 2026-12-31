'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { host: player } = require('./support/host.cjs')
const { cutTake } = require('../../src/editor/model/capture.js')
const { build } = require('../../src/editor/model/create.js')
const {
  addPart,
  addPad,
  addSource,
  route,
  insert,
  clean,
  addMod,
  replace,
  remove
} = require('../../src/editor/model/compose.js')
const { addWire } = require('../../src/editor/model/oscillators.js')
const { groups } = require('../../src/editor/model/groups.js')
const { ranges } = require('../../src/editor/model/ranges.js')
const { Session } = require('../../src/editor/model/session.js')
const { inputPath, receiveInputs, receivePaths } = require('../../src/editor/model/receive.js')
const { copyParts, paste } = require('../../src/editor/model/transfer.js')
const { amplitude } = require('./support/overlap.cjs')
const { media, validate } = require('../../src/editor/model/material.js')

const max = (row) => row.reduce((p, x) => Math.max(p, Math.abs(x)), 0)
const error = (a, b, start = 0) => max(a.map((x, i) => (i < start ? 0 : x - b[i])))
const flat = { a: 0.1, d: 1, s: 100, r: 1, level: 3.0103 }

function setup() {
  const p = build('One stream')
  const input = addPart(p, 'osc', 'Donor', '', { shape: 0, level: 35 }, flat)
  input.keyHigh = 47
  const receiver = addPart(p, 'receive', 'Answer', '', { listen: input.id }, flat)
  receiver.keyLow = 48
  const dry = groups.add(p, [input], 'Dry')
  dry.level = 0
  p.main.level = -9
  clean(p)
  return { p, input, receiver, dry }
}

function host(p, rate = 48000, block = 128) {
  const a = player(p, rate)
  return {
    on: (key) => a.on(key, 'h' + key, 127),
    off: (key) => a.off('h' + key),
    solo: (id) => a.post({ type: 'solo', id }),
    info: a.info,
    send: a.post,
    keep: a.keep,
    play: (n) => a.render(n, block)
  }
}

test('a late key joins the live phase, an early key waits and both part orders agree', () => {
  for (const rate of [44100, 48000, 96000]) {
    const { p } = setup()
    const run = (amount, keys, patch = p) => {
      const a = host(patch, rate, 37)
      for (const key of keys) a.on(key)
      return a.play(amount)[0]
    }
    const ref = run(7021, [36, 61])
    assert.ok(max(ref) > 0.05)
    assert.equal(error(ref, run(7021, [61, 36])), 0)
    const late = host(p, rate)
    late.on(36)
    assert.equal(max(late.play(2021)[0]), 0)
    late.on(61)
    assert.ok(error(ref.slice(2021), late.play(5000)[0], 32) < 2e-7)
    const early = host(p, rate)
    early.on(61)
    assert.equal(max(early.play(37219)[0]), 0)
    early.on(36)
    const response = early.play(7021)[0]
    assert.ok(error(ref, response, 32) < 2e-7)
    const backwards = structuredClone(p)
    backwards.parts.reverse()
    assert.equal(error(ref, run(7021, [61, 36], backwards)), 0)
  }
})

test('a delayed amp reads the matching sample and a receiver hears a stereo chord once', () => {
  const { p, input, receiver } = setup()
  input.amp.pan = -45
  receiver.amp.wait = 0.42
  const mix = (keys) => {
    const a = host(p, 48000, 23)
    for (const key of keys) a.on(key)
    return a.play(3317)
  }
  const both = mix([36, 61, 41]),
    low = mix([36, 61]),
    high = mix([61, 41])
  assert.ok(max(low[0]) > max(low[1]))
  for (let j = 0; j < 2; ++j)
    assert.ok(
      error(
        both[j],
        low[j].map((x, i) => x + high[j][i])
      ) < 1e-6
    )
  receiver.amp.wait = 0
  const early = mix([36, 61, 41])
  for (let j = 0; j < 2; ++j) assert.ok(error(both[j], early[j], 32) < 1e-7)
})

test('a dry group and solo on the receiving part never starve its input', () => {
  const { p, input, receiver } = setup()
  const get = (solo) => {
    const a = host(p)
    if (solo) a.solo(solo)
    a.on(36)
    a.on(61)
    return a.play(3200)[0]
  }
  const before = get()
  assert.ok(max(before) > 0.03)
  assert.equal(error(before, get(receiver.id)), 0)
  addMod(p, 'follower', 'Same part', { listen: input.id })
  assert.equal(error(before, get()), 0)
  delete receiver.sources[0].listen
  assert.equal(max(get()), 0)
})

test('changing one finger leaves the other per-note string intact', () => {
  const { p } = setup()
  const receiver = p.parts[1]
  insert(p, receiver, 'string', { mix: 100, decay: 900, key: 100 })
  const play = (keys) => {
    const a = host(p)
    for (const k of keys) a.on(k)
    a.on(36)
    a.play(6789)
    if (keys.includes(61)) a.off(61)
    return a.play(15421)[0]
  }
  const pair = play([61, 67]),
    a = play([61]),
    b = play([67])
  assert.ok(max(pair) > 0.001 && max(b) > 0.001)
  assert.ok(
    error(
      pair,
      a.map((x, i) => x + b[i])
    ) < 2e-6
  )
})

test('receive links survive a file and a second hop, self and longer cycles fail closed', () => {
  const { p, input, receiver } = setup()
  receiver.keyHigh = 62
  const end = addPart(p, 'receive', 'Last', '', { listen: receiver.id }, flat)
  end.keyLow = 63
  groups.add(p, [receiver], 'Middle').level = 0
  p.parts.reverse()
  clean(p)
  validate(p)
  const saved = media.pack(p)
  const r = media.open(saved).patch
  assert.equal(r.parts[0].sources[0].listen, receiver.id)
  const a = host(r)
  for (const k of [66, 36, 53]) a.on(k)
  assert.ok(max(a.play(1024)[0]) > 0.03)
  receiver.sources[0].listen = receiver.id
  assert.throws(() => host(p))
  assert.throws(() => media.pack(p))
  receiver.sources[0].listen = end.id
  assert.throws(() => host(p))
  assert.throws(() => media.pack(p))
  receiver.sources[0].listen = input.id
  assert.doesNotThrow(() => media.pack(p))
})

test('the sender meter stops while the receiving string is still ringing', () => {
  const { p, receiver } = setup()
  insert(p, receiver, 'string', { mix: 100, decay: 1100, key: 100 })
  const a = host(p)
  const meter = () => a.info().levels[receiver.sources[0].id]
  a.on(36)
  a.play(2000)
  const first = meter()
  assert.ok(first.input > 0.05)
  assert.equal(first.output, 0)
  a.on(60)
  a.play(4100)
  const both = meter()
  assert.ok(both.input > 0.05 && both.output > 0.001)
  a.off(36)
  a.play(4800)
  meter()
  a.play(1024)
  const ring = meter()
  assert.equal(ring.input, 0)
  assert.ok(ring.output > 0.0001)
  assert.deepEqual(meter(), { input: 0, output: 0 })
})

test('a listening path opens both sides of a split and shares a key when they overlap', () => {
  const { p, input, receiver } = setup()
  const path = receivePaths(p.parts, input).get(receiver.id)
  assert.deepEqual(path, [input, receiver])
  assert.deepEqual(inputPath(new Session(p), receiver.sources[0]), path)
  const notes = ranges.along(p, path, 62, 109, false)
  assert.deepEqual(notes.map((n) => n.key), [47, 62])

  const play = (notes) => {
    const h = player(p)
    h.post({ type: 'listen', id: receiver.id })
    notes.forEach((n, i) => h.on(n.key, 'test' + i, n.v, { whenIdle: true }))
    return max(h.run(80))
  }
  assert.equal(play(notes.slice(1)), 0)
  assert.ok(play(notes) > 0.01)

  // a held cut needs history, never an extra simultaneous key.
  receiver.sources[0].clock = 1
  assert.deepEqual(inputPath(new Session(p), receiver), [receiver])
  assert.equal(receivePaths(p.parts, input).has(receiver.id), false)
  assert.ok(!receiveInputs(p.parts, input).includes(receiver))

  input.keyHigh = 53
  receiver.velLow = 104
  assert.deepEqual(ranges.along(p, path, 62, 44, false), [{ key: 53, v: 104, pad: '' }])
})

test('a picked ridge can ring a second pad through a whole pad input', () => {
  const p = build('Drum', 'Drum')
  const stick = addPad(p, 'Stick', 42)
  const body = addPad(p, 'Body', 47)
  const hand = addPart(p, 'contact', 'Wood', stick.id, { clock: 1 }, flat)
  const bell = addPart(p, 'receive', 'Bell', body.id, { listen: stick.id }, flat)
  insert(p, bell, 'string', { decay: 320, mix: 100 })
  const path = receivePaths(p.parts, hand).get(bell.id)
  const direct = inputPath(new Session(p), bell.sources[0])
  assert.deepEqual(direct, [stick, bell])
  const notes = ranges.along(p, path, 60, 100, false)
  assert.deepEqual(ranges.along(p, direct, 60, 100, false), notes)
  assert.deepEqual(notes.map((n) => n.pad), [stick.id, body.id])

  const h = player(p)
  const strike = { id: hand.sources[0].id, index: 0 }
  h.post({ type: 'listen', id: bell.id, strike })
  for (const n of notes) h.on(n.key, n.pad, n.v, { pad: n.pad, whenIdle: true })
  assert.ok(max(h.run(120)) > 0.001)
  assert.equal(h.info().count, 2)
  h.on(42, 'key', 97)
  h.run(80)
  assert.equal(h.info().count, 1)
})

test('switching models preserves the sender until it disappears and never invites a cycle', () => {
  const { p, input, receiver } = setup()
  const m = receiver.sources[0]
  const other = addPart(p, 'receive', 'End', '', { listen: receiver.id }, flat)
  const available = (owner) => receiveInputs(p.parts, owner).map((b) => b.id)
  assert.deepEqual(available(input), [])
  assert.deepEqual(available(receiver), [input.id])
  replace(p, m, 'noise')
  assert.deepEqual(available(input), [])
  assert.equal(m.variants.receive.listen, input.id)
  assert.equal(receivePaths(p.parts, input).has(other.id), false)
  const q = media.open(media.pack(p)).patch,
    n = q.parts[1].sources[0]
  replace(q, n, 'receive')
  assert.equal(n.listen, input.id)
  assert.equal(remove(p, input), true)
  assert.equal(m.variants.receive.listen, undefined)
  replace(p, m, 'receive')
  assert.equal(m.listen, undefined)
  assert.equal(other.sources[0].listen, receiver.id)
  assert.doesNotThrow(() => media.pack(p))
})

test('copying both parts retargets the link while copying only the receiver leaves it open', () => {
  const { p, input, receiver } = setup()
  const both = copyParts(p, [receiver, input])
  const answer = paste(p, both)
  assert.equal(answer.sources[0].listen, p.parts.at(-1).id)
  assert.notEqual(answer.sources[0].listen, input.id)
  const alone = paste(p, copyParts(p, [receiver]))
  assert.equal(alone.sources[0].listen, undefined)
  assert.doesNotThrow(() => media.pack(p))
})

test('a received sine moves both sidebands while Follower only moves the level', () => {
  const { p: patch, input, receiver } = setup()
  Object.assign(input.sources[0], { width: 0, level: 77 })
  const stream = receiver.sources[0]
  stream.level = 0
  const carrier = addSource(patch, receiver, 'osc', { shape: 0, width: 0, level: 72 })
  addWire(patch, receiver, stream, carrier, { link: 3, depth: 100 })
  patch.parts.reverse()
  clean(patch)

  const other = structuredClone(patch)
  const [upper, low] = other.parts
  delete upper.wires
  upper.sources.shift()
  upper.sources[0].level = 0
  const env = addMod(other, 'follower', 'Level', { listen: low.id, sense: 0, a: 1, r: 10 })
  route(other, env, upper.sources[0], 'level', 56)
  clean(other)
  for (const [key, lo] of [
    [45, 110],
    [38, 440 * 2 ** (-31 / 12)]
  ]) {
    const hear = (p) => {
      const a = host(p)
      a.on(69)
      a.on(key)
      return a.play(48000)[0]
    }
    const ring = hear(patch),
      envelope = hear(other)
    assert.ok(amplitude(ring, 440) < 1e-5)
    assert.ok(amplitude(envelope, 440) > 0.05)
    for (const pitch of [440 - lo, 440 + lo]) {
      assert.ok(amplitude(ring, pitch) > 0.04)
      assert.ok(amplitude(envelope, pitch) < 0.0001)
    }
  }
  for (const mode of [0, 1, 3]) {
    patch.parts[0].wires[0].link = mode
    assert.doesNotThrow(() => media.pack(patch))
  }
  for (const mode of [2, 4]) {
    patch.parts[0].wires[0].link = mode
    assert.throws(() => media.pack(patch))
  }
})
test('a whole pad includes both signed channels before an envelope follower can rectify it', () => {
  const p = build('Surface', 'Drum')
  const face = addPad(p, 'Face', 48)
  const answer = addPad(p, 'Answer', 51)
  const receiver = addPart(p, 'receive', 'Strings', answer.id, { listen: face.id }, flat)
  const left = addPart(p, 'osc', 'Left', face.id, { shape: 0, level: 37 }, { ...flat, pan: -100 })
  const right = addPart(
    p,
    'osc',
    'Right',
    face.id,
    { shape: 0, level: 33, pitch: 7 },
    { ...flat, pan: 100 }
  )
  const follower = addMod(p, 'follower', 'Touch', { listen: face.id })
  p.main.level = -14
  const get = (from) => {
    receiver.sources[0].listen = from
    const a = host(media.open(media.pack(p)).patch, 48000, 23)
    a.solo(receiver.id)
    a.on(51)
    a.on(48)
    const result = a.play(5760)
    assert.ok(a.info().levels[follower.id].input > 0.05)
    return result
  }
  const both = get(face.id)
  const first = get(left.id)
  const second = get(right.id)
  assert.ok(max(first[0]) > 0.03 && max(second[1]) > 0.03)
  assert.ok(max(first[1]) < 0.00001 && max(second[0]) < 0.00001)
  assert.ok(error(both[0], first[0]) < 1e-7)
  assert.ok(error(both[1], second[1]) < 1e-7)
  assert.ok(both[0].some((x) => x < -0.01))
  assert.ok(both[1].some((x) => x < -0.01))
  p.parts.reverse()
  assert.deepEqual(get(face.id), both)
})

test('a receiver cannot listen to itself through a pad or a parked model', () => {
  const p = build('Chain', 'Drum')
  const a = addPad(p, 'Felt', 48)
  const b = addPad(p, 'Body', 51)
  const c = addPad(p, 'Edge', 52)
  const send = addPart(p, 'osc', 'Strike', a.id)
  const wire = addPart(p, 'receive', 'Wire', b.id, { listen: a.id }, flat)
  const edge = addPart(p, 'receive', 'Rim', c.id, { listen: wire.id }, flat)
  const upper = addPart(p, 'osc', 'Stick', b.id)
  const offered = (owner) => receiveInputs(p.parts, owner, p.pads).map((d) => d.id)
  assert.deepEqual(offered(send), [])
  assert.deepEqual(offered(wire), [a.id])
  assert.deepEqual(offered(upper), [a.id, c.id])
  assert.deepEqual(offered(edge), [a.id, b.id])
  const m = wire.sources[0]
  for (const forbidden of [b.id, p.main.id, c.id, edge.id]) {
    m.listen = forbidden
    assert.throws(() => media.pack(p))
  }
  m.listen = a.id
  replace(p, m, 'noise')
  assert.deepEqual(offered(send), [])
  const saved = media.open(media.pack(p)).patch
  assert.equal(saved.parts[1].sources[0].variants.receive.listen, a.id)
  m.variants.receive.listen = b.id
  assert.throws(() => media.pack(p))
})

function record(clock, rate = 48000, block = 128, delay = 0) {
  const { p, receiver } = setup()
  const source = receiver.sources[0]
  Object.assign(source, { clock, size: 104, wait: 35, root: 60, track: 100 })
  receiver.amp.wait = delay
  const a = host(media.open(media.pack(p)).patch, rate, block)
  const play = (ms) => a.play(Math.round((rate * ms) / 1000))[0]
  const keep = () => a.keep(source.id)
  assert.equal(keep().length, 0)
  a.on(45)
  play(220)
  a.off(45)
  play(25)
  a.on(60)
  const first = play(215)
  return { a, first, keep, play, p, source }
}

test('Hold keeps the first cut for a chord while Live follows the next note', () => {
  const follow = record(0)
  assert.equal(max(follow.first), 0)
  assert.equal(follow.keep().length, 0)
  follow.a.on(42)
  assert.ok(amplitude(follow.play(1200), 92.5) > 0.04)

  const { a, first, keep, play } = record(1)
  const cut = keep()
  assert.equal(cut.length, 4992)
  assert.ok(max(first) > 0.05)
  a.on(42)
  const held = play(1600)
  assert.equal(error(held, record(1).play(1600)), 0)
  assert.ok(amplitude(held, 110) > 0.04 && amplitude(held, 92.5) < 0.0005)
  a.on(72)
  const both = play(1200)
  assert.ok(amplitude(both, 220) > 0.04 && amplitude(both, 110) > 0.04)
  a.off(60)
  a.off(72)
  a.off(42)
  play(27)
  assert.equal(error(keep(), cut), 0)
  a.on(60)
  play(180)
  assert.ok(error(keep(), cut) > 0.1)
  a.off(60)
  const second = keep()
  play(1850)
  assert.equal(error(keep(), second), 0)
  a.send({ type: 'panic' })
  assert.equal(keep().length, 0)
})

test('Reverse and delayed keys keep sample-accurate windows across host block sizes', () => {
  for (const rate of [44100, 48000, 96000]) {
    const early = record(1, rate)
    const a = record(1, rate, 128, 0.44)
    const b = record(1, rate, 37, 0.44)
    const reverse = record(2, rate, 51, 0.44)
    assert.equal(a.keep().length, Math.round(rate * 0.104))
    assert.equal(error(a.keep(), b.keep()), 0)
    assert.ok(error(a.first, b.first) < 1e-7)
    assert.equal(error(reverse.keep(), a.keep().reverse()), 0)
    const offset = Math.ceil(0.00044 * rate)
    assert.equal(error(early.keep().subarray(offset), a.keep()), 0)
    assert.ok(error(a.first, reverse.first) > 0.01)
  }
})

test('editing keeps the same input, switching inputs or replacing a patch forgets it', () => {
  const { a, p, source, keep, play } = record(1)
  const cut = keep()
  const reload = (restart) => {
    a.send({ type: 'program', patch: p, restart })
    play(3)
  }
  const other = addPart(p, 'noise', 'New input')
  clean(p)
  reload(false)
  assert.equal(keep().length, cut.length)
  assert.equal(error(keep(), cut), 0)
  source.listen = other.id
  reload(false)
  assert.equal(max(keep()), 0)
  reload(true)
  assert.equal(keep().length, 0)
})

test('a kept cut retains quiet edges and uses the capture editor root', () => {
  const samples = new Float32Array(12000)
  samples.fill(0.25, 920, 11260)
  const input = { samples, rate: 48000 }
  const cut = cutTake(input, 'Held', 63, true)
  assert.equal(cut.root, 63)
  assert.equal(cut.samples.length, samples.length)
  assert.equal(error(cut.samples, samples), 0)
  assert.ok(cutTake(input, 'Normal', 63).samples.length < samples.length)
  samples.fill(0)
  assert.throws(() => cutTake(input, 'Empty', 63, true), /No sound/)
})

test('a staggered amp cannot replace a cut under another finger, even one sample late', () => {
  for (const [delay, block] of [
    [0.01, 128],
    [0.44, 37],
    [1.1, 7],
    [6, 128]
  ]) {
    const { a, keep, play } = record(1, 48000, block, delay)
    const original = keep()
    a.on(42)
    play(186)
    a.on(72)
    play(210)
    assert.equal(error(original, keep()), 0)
    a.off(60)
    play(70)
    assert.equal(error(original, keep()), 0)
    a.off(72)
    play(16)
    a.on(60)
    play(60)
    assert.ok(error(original, keep()) > 0.1)
  }
})

test('Shutter holds the same 254 ms first stroke in both directions', () => {
  const first = (side) => {
    const p = library.get('shutter').open()[side]
    const a = host(p)
    a.send({ type: 'loop', play: true })
    const left = a.play(38400)[0]
    return { left, samples: a.keep(p.parts[0].sources[0].id) }
  }
  const a = first('patch')
  const b = first('other')
  assert.equal(a.samples.length, 12192)
  assert.equal(error(a.samples, b.samples.reverse()), 0)
  assert.equal(error(a.left.subarray(0, 12000), b.left), 0)
  assert.ok(error(a.left, b.left) > 0.1)
})

test('the display follows the recorded window when later fingers change Length or Back', () => {
  const { a, keep, play, source } = record(1)
  const status = () => {
    const info = a.info()
    return { cut: info.captured[source.id], head: info.cursor[source.id] }
  }
  const cut = keep()
  const first = status()
  assert.deepEqual(first.cut, { age: 0.215, back: 0.035, length: 0.104 })
  assert.ok(first.head >= 0.035 && first.head <= 0.139)
  const { id } = source
  a.send({
    type: 'panel',
    changes: [
      { id, key: 'wait', value: 160 },
      { id, key: 'size', value: 22 }
    ]
  })
  a.on(72)
  play(115)
  const later = status()
  assert.deepEqual(later.cut, { age: 0.33, back: 0.035, length: 0.104 })
  assert.ok(later.head >= 0.16 && later.head <= 0.182)
  assert.equal(error(keep(), cut), 0)
  a.off(60)
  a.off(72)
  play(110)
  assert.equal(status().cut.length, 0.104)
  a.send({ type: 'panic' })
  assert.equal(status().cut, undefined)
})
