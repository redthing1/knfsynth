'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { wasmModule } = require('./setup.cjs')
const { runtime } = require('../../src/host/wasm/runtime.js')
const { encodeTo } = require('../../src/host/wasm/messages.js')
const { delivery } = require('../../src/host/wasm/delivery.js')
const { workletPort } = require('../../src/host/web/audio.js')
const { limits, nodeIds } = require('../../src/knf/patch/catalog.js')
const { validate, media } = require('../../src/editor/model/material.js')
const { build, partials } = require('../../src/editor/model/create.js')
const { copy } = require('../../src/editor/model/patch.js')
const { addPart, addSource, addPad, insert } = require('../../src/editor/model/compose.js')

function spectrum() {
  const bank = partials(96)
  bank.points = [0, 0.3, 0.7, 1].map((at) => ({ ...copy(bank.points[0]), at }))
  return bank
}

function sparseBanks() {
  const patch = build('Sparse banks')
  for (let i = 0; i < 12; i++) {
    const bank = partials(limits.partials)
    const point = bank.points[0]
    point.levels.fill(0)
    point.phases.fill(0)
    point.levels[i] = 0.5
    bank.points = Array.from({ length: limits.frames }, (_, j) => ({
      ...copy(point),
      at: j / (limits.frames - 1)
    }))
    addPart(patch, 'bank', 'Layer ' + i, '', { partials: bank })
  }
  return patch
}

// Compare the actual message stream against independent graphs carrying every value inline.
function compare() {
  const live = runtime(wasmModule(), 48000, nodeIds)
  const reference = runtime(wasmModule(), 48000, nodeIds)
  let packet
  const send = encodeTo((command) => {
    if (command.type === 'program') packet = command.data
    live.message(command)
    if (command.type !== 'program') reference.message(command)
  })

  function message(command) {
    send(command)
    if (command.type === 'program') {
      const data = new TextEncoder().encode(JSON.stringify({ patch: command.patch, drawings: [] }))
      reference.message({ type: 'program', restart: command.restart, phases: [], solo: 0, data })
      return JSON.parse(new TextDecoder().decode(packet))
    }
  }

  function listen() {
    const channels = Array.from({ length: 4 }, () => new Float32Array(1024))
    const [a, b, x, y] = channels
    live.render(a, b)
    reference.render(x, y)
    assert.deepEqual(a, x)
    assert.deepEqual(b, y)
    assert(a.some((sample) => sample !== 0))
    return a
  }
  return { message, listen }
}

test('drawing batches keep the held sound live and publish the whole graph at once', () => {
  const live = runtime(wasmModule(), 48000, nodeIds)
  const reference = runtime(wasmModule(), 48000, nodeIds)
  const inbox = delivery(live, assert.fail)
  const packets = []
  const port = {
    postMessage(packet, transfer) {
      const data = structuredClone(packet, { transfer })
      for (const batch of packet.batches || []) assert.equal(batch.byteLength, 0)
      packets.push(data)
      inbox.receive(data)
    }
  }
  const send = workletPort(port, assert.fail)
  const pair = () => [new Float32Array(128), new Float32Array(128)]
  const actual = pair()
  const expected = pair()
  function compareBlock() {
    inbox.advance()
    live.render(...actual)
    reference.render(...expected)
    assert.deepEqual(actual, expected)
    assert.deepEqual(live.info(), reference.info())
  }

  const small = build('Plain')
  addPart(small, 'osc', 'Tone')
  send({ type: 'program', patch: small, revision: 1 })
  send({ type: 'on', id: 'held', key: 53, v: 99 })
  for (const packet of packets.splice(0)) reference.message(packet)
  compareBlock()

  const patch = sparseBanks()
  send({ type: 'program', patch, revision: 2 })
  send({ type: 'on', id: 'lifted', key: 60, v: 90 })
  send({ type: 'off', id: 'lifted' })
  insert(patch, patch.parts[0], 'filter')
  send({ type: 'program', patch, revision: 3 })
  const [banks, filtered] = packets.filter((m) => m.type === 'program')
  assert.ok(banks.batches.length > 1)
  assert.equal(filtered.batches, undefined)

  for (let i = 0; i < banks.batches.length; i++) {
    compareBlock()
    assert.equal(live.info().revision, 1)
  }
  for (const program of [banks, filtered]) {
    // The old sound must still match exactly during decode and preparation.
    compareBlock()
    compareBlock()
    reference.message(program)
    compareBlock()
    assert.equal(live.info().revision, program.revision)
    assert.equal(live.info().count, 1)
  }
})

test('the drawing limit applies to all batches of one program together', () => {
  const patch = build('A bank')
  addPart(patch, 'bank', 'Tone', '', { partials: spectrum() })
  const live = runtime(wasmModule(), 48000, nodeIds)
  const packets = []
  const send = encodeTo((m) => packets.push(m))
  send({ type: 'program', patch, revision: 1 })
  send({ type: 'program', patch, revision: 2 })
  live.message(packets[0])

  const refs = Array(3 * limits.parts * limits.chain).fill(0)
  const batch = new TextEncoder().encode(JSON.stringify(refs))
  assert.throws(() => live.message({ ...packets[1], batches: [batch] }), /Invalid drawing list/)
  assert.equal(live.info().revision, 1)
  live.message(packets[1])
  assert.equal(live.info().revision, 2)
})

test('a bad drawing in the first batch leaves the later slots reusable', () => {
  const patch = sparseBanks()
  const { message, listen } = compare()
  const first = patch.parts[0].sources[0].partials.points[0]
  first.levels.pop()
  assert.throws(() => message({ type: 'program', patch }), /Invalid/)
  first.levels.push(0)
  const { drawings } = message({ type: 'program', patch })
  assert.equal(drawings.filter(Number.isInteger).length, patch.parts.length - 1)
  message({ type: 'on', id: 'note', key: 52, v: 99 })
  listen()
})

test('two layers share an unchanged bank, then diverge and rejoin while a note is held', () => {
  const patch = build('Two banks')
  const part = addPart(patch, 'bank', 'Strings', '', { partials: spectrum() })
  const high = addSource(patch, part, 'bank', { pitch: 12, partials: spectrum() })
  const { message, listen } = compare()
  const load = () => message({ type: 'program', patch }).drawings

  assert.equal(load().length, 1)
  message({ type: 'on', id: 'key', key: 55, v: 104 })
  listen()
  insert(patch, part, 'filter')
  assert.deepEqual(load(), [0])
  listen()

  high.partials.points[0].levels[0] = 0.3
  message({ type: 'panel', changes: [{ id: high.id, key: 'partials', value: high.partials }] })
  listen()

  high.partials.points[0].levels[0] = 0
  const changed = load()
  assert.equal(changed[0], 0)
  assert.equal(changed[1].kind, 'bank')
  listen()

  part.sources.reverse()
  assert.deepEqual(load(), [1, 0])
  listen()

  high.partials = spectrum()
  assert.deepEqual(load(), [1])
  listen()
  const cold = message({ type: 'program', patch, restart: true })
  assert.equal(cold.drawings[0].kind, 'bank')
})

test('dense banks keep their phase, ringing and stroke edits in a mixed drawing stream', () => {
  const patch = build('Dense strokes', 'Drum')
  const pad = addPad(patch, 'Plate', 38)
  const tone = spectrum()
  tone.points = Array.from({ length: 8 }, (_, i) => ({
    at: i / 7,
    phases: tone.offsets.map((_, h) => Math.sin(h + i) * 0.45),
    levels: tone.offsets.map((_, h) => (1 - i / 8) / (1 + h))
  }))
  tone.offsets[3] = -23.7
  tone.rings = tone.offsets.map((_, i) => 125 + 10 * i)
  tone.group[0] = 1
  const layer = addPart(patch, 'bank', 'Tone', pad.id, { partials: tone })
  const field = addSource(patch, layer, 'field')
  field.points = Array.from({ length: 32 }, (_, i) => ({
    at: i / 31,
    bands: [...field.points[0].bands]
  }))
  const source = layer.sources[0]
  const other = copy(tone)
  other.points[0].phases[1] = -0.4
  const scope = pad.id + 'B'
  patch.local[scope] = { [source.id + '.partials']: other }

  const { message, listen } = compare()
  const load = () => message({ type: 'program', patch: validate(patch) })
  load()
  assert.equal(load().drawings.filter(Number.isInteger).length, 3)
  message({ type: 'on', id: 'hit', key: pad.key, v: 99, pad: pad.id, alt: true })
  listen()

  other.points[0].phases[1] = 0.12
  message({ type: 'panel', changes: [{ id: source.id, key: 'partials', value: other, scope }] })
  listen()
  load()
  listen()
  assert.equal(load().drawings.filter(Number.isInteger).length, 3)
})

test('packed and saved banks reject the same malformed rows and accept the next edit', () => {
  const patch = sparseBanks()
  const bank = patch.parts[0].sources[0].partials
  const point = bank.points[0]
  for (const [row, value] of [
    [bank.group, 1.3],
    [bank.group, 256],
    [bank.offsets, NaN],
    [point.levels, '0'],
    [point.levels, -0.01],
    [point.phases, 0.501]
  ]) {
    const old = row[0]
    row[0] = value
    assert.throws(() => validate(patch), /Invalid/)
    assert.throws(() => media.pack(patch), /Invalid/)
    row[0] = old
    validate(patch)
  }
})

test('a rejected graph keeps the following noise field and pad override in their own slots', () => {
  const patch = build('Strokes', 'Drum')
  const pad = addPad(patch, 'Snare', 38)
  const part = addPart(patch, 'bank', 'Skin', pad.id, { partials: spectrum() })
  const field = addSource(patch, part, 'field')
  const bands = field.points[0].bands
  field.points = Array.from({ length: 32 }, (_, i) => ({ at: i / 31, bands: [...bands] }))
  const override = spectrum()
  override.points[0].levels.fill(0)
  patch.local[pad.id + 'B'] = { [part.sources[0].id + '.partials']: override }

  const { message, listen } = compare()
  const load = () => message({ type: 'program', patch }).drawings
  assert.equal(load().length, 3)
  message({ type: 'on', id: 'main', key: 38, v: 100, pad: pad.id })
  const first = listen()

  const original = part.sources[0].partials
  part.sources[0].partials = { ...spectrum(), offsets: [] }
  field.points[0].bands[0] = 0.37
  assert.throws(load, /Invalid/)
  listen()

  part.sources[0].partials = original
  const accepted = load()
  assert.equal(accepted.filter(Number.isInteger).length, 2)
  message({ type: 'on', id: 'ghost', key: 38, v: 100, pad: pad.id, alt: true })
  assert.notDeepEqual(listen(), first)
})

test('a spectral program and a live table change keep the old voices intact until every frame is ready', () => {
  const live = runtime(wasmModule(), 48000, nodeIds)
  const immediate = runtime(wasmModule(), 48000, nodeIds)
  const inbox = delivery(live, assert.fail)
  const a = new Float32Array(128),
    b = new Float32Array(128),
    other = new Float32Array(128)
  let last
  const send = encodeTo((message) => {
    last = message
    inbox.receive(message)
  })
  const equalBlock = () => {
    live.render(a, other)
    immediate.render(b, other)
    assert.deepEqual(a, b)
  }
  const patch = build('Frost')
  const m = addPart(patch, 'table', 'Mouth').sources[0]
  send({ type: 'program', patch, revision: 1, restart: true })
  immediate.message(last)
  send({ type: 'on', id: 'held', key: 54, v: 91 })
  immediate.message(last)
  inbox.advance()
  equalBlock()
  const steps = 17
  const frames = Array.from({ length: steps }, (_, i) => ({
    at: i / (steps - 1),
    samples: Array.from({ length: limits.cycleSamples }, (_, j) =>
      Math.sin(2 * Math.PI * (i / steps + j / limits.cycleSamples))
    )
  }))
  m.cycles = { blend: 'spectral', rows: [{ at: 0, frames }] }
  Object.assign(m, { seek: 41 })
  send({ type: 'program', patch, revision: 2, restart: false })
  const program = last
  let blocks = 0
  while (live.info().revision === 1 && blocks++ < steps * 2) {
    inbox.advance()
    if (live.info().revision === 2) immediate.message(program)
    equalBlock()
  }
  assert.equal(live.info().revision, 2)
  assert.ok(blocks > steps / 2)

  frames.reverse().forEach((frame, i) => (frame.at = i / (steps - 1)))
  send({
    type: 'panel',
    changes: [
      { id: m.id, key: 'cycles', value: m.cycles },
      { id: m.id, key: 'seek', value: 27 }
    ]
  })
  const edit = last
  // no partially published fields. a release must reach the old sound.
  inbox.advance()
  equalBlock()
  send({ type: 'off', id: 'held' })
  immediate.message(last)
  for (let i = 0; i < 4; i++) {
    inbox.advance()
    equalBlock()
  }
  send({ type: 'on', id: 'another', key: 68, v: 110 })
  for (let i = 0; i < steps * 2; i++) inbox.advance()
  immediate.message(edit)
  immediate.message(last)
  for (let i = 0; i < 8; i++) equalBlock()
  assert.ok(a.some((v) => v))
})
