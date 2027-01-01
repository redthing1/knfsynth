'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { wasmModule, library, renderNote } = require('./setup.cjs')
const { addPart, addSource, replace } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { addWire } = require('../../src/editor/model/oscillators.js')
const { playback } = require('../../src/host/playback.js')
const { delivery } = require('../../src/host/wasm/delivery.js')
const { encodeTo } = require('../../src/host/wasm/messages.js')
const { programEncoder } = require('../../src/host/wasm/program.js')
const { runtime } = require('../../src/host/wasm/runtime.js')
const { nodeIds } = require('../../src/knf/patch/catalog.js')

function recording(id, frames) {
  const samples = new Float32Array(frames)
  for (let i = 0; i < frames; i++) samples[i] = 0.33 * Math.cos(i / 43)
  return [new TextEncoder().encode(id), { rate: 48000, samples }]
}
function player() {
  const run = runtime(wasmModule(), 48000, nodeIds)
  const errors = []
  const inbox = delivery(run, (m) => errors.push(m))
  const left = new Float32Array(128),
    right = left.slice()
  function render() {
    inbox.advance()
    run.render(left, right)
    return left
  }
  return { inbox, render, errors, run, send: encodeTo(inbox.receive) }
}

test('the player only needs the outlet of a parked model while the file keeps its drawing', () => {
  const p = build('Carrier')
  const part = addPart(p)
  const tone = part.sources[0]
  const table = addSource(p, part, 'table', { level: 0 })
  addWire(p, part, table, tone, { depth: 28 })
  const note = () => renderNote(p, { keys: [60], frames: 2048 })
  const original = note()

  replace(p, table, 'noise')
  const parked = JSON.parse(programEncoder()(p).body).patch.parts[0].sources[1].variants.table
  assert.deepEqual(parked, { kind: 'table', id: table.id })
  assert.notDeepEqual(note(), original)

  const saved = media.open(media.pack(p)).patch
  delete saved.parts[0].sources[1].variants.table.cycles
  assert.throws(() => validate(saved))
  replace(p, table, 'table')
  assert.deepEqual(note(), original)
})

test('a replacement becomes audible only when its whole recording has arrived', () => {
  const { inbox, render, errors, run, send } = player()
  const patch = library.get('init').open().patch
  send({ type: 'program', patch, restart: true, revision: 1 })
  send({ type: 'on', id: 'key', key: 48, v: 96 })
  for (let i = 0; i < 4; i++) render()

  const file = recording('long', 160000)
  const take = build('New material')
  addPart(take, 'take', 'Attack', '', { asset: { id: 'long' }, track: 0 })
  const data = new TextEncoder().encode(programEncoder()(take, true).body)
  inbox.receive({ type: 'materials', items: [file] })
  inbox.receive({
    type: 'program',
    data,
    phases: [],
    revision: 2,
    restart: false
  })
  // Two blocks for the first 128k frames. The last chunk shares a block
  // with decoding, then voices are prepared before the held key moves.
  for (let i = 0; i < 4; ++i) {
    assert.ok(render().some((x) => x !== 0))
    assert.equal(run.info().revision, 1)
  }
  const first = render().slice()
  assert.deepEqual(errors, [])
  assert.equal(run.info().revision, 2)
  assert.equal(run.info().count, 1)
  assert.ok(first.some((x) => x !== 0))

  const reference = runtime(wasmModule(), 48000, nodeIds)
  reference.message({ type: 'materials', items: [file] })
  reference.message({
    type: 'program',
    data,
    phases: [],
    restart: true
  })
  reference.message({ type: 'on', handle: 1, key: 48, v: 96 })
  const left = new Float32Array(128),
    right = left.slice()
  for (let i = 0; i < 8; i++) reference.render(left, right)
  reference.render(left, right)
  assert.deepEqual(first, left)
})

test('a delayed preset change lets the previous keys release while the take loads', () => {
  const { inbox, send, run, render, errors } = player()
  const patch = library.get('init').open().patch
  patch.parts[0].amp.r = 1
  send({ type: 'program', patch, revision: 1 })
  send({ type: 'on', id: 'old', key: 60, v: 96 })
  for (let i = 0; i < 6; i++) render()

  inbox.receive({ type: 'materials', items: [recording('long', 560000)] })
  send({ type: 'program', patch: library.get('sunroom').open().patch, restart: true, revision: 2 })
  send({ type: 'off', id: 'old' })
  send({ type: 'on', id: 'new', key: 65, v: 96 })

  assert.ok(render().some((x) => x !== 0))
  for (let i = 1; i < 8; i++) render()
  assert.equal(run.info().revision, 1)
  assert.equal(run.info().count, 0)
  render()
  assert.equal(run.info().revision, 2)
  assert.equal(run.info().pitch, 65)
  assert.deepEqual(errors, [])
})

test('a queued restart plays the latest expression on both sides of a transfer', async () => {
  const { run, send, inbox, render, errors } = player()
  const audio = playback({ started: true }, { update() {}, error: assert.fail })
  const patch = library.get('init').open().patch
  const check = (revision, pitch, pressure, wheel) => {
    render()
    const state = run.info()
    assert.equal(state.revision, revision)
    assert.equal(state.pitch, pitch)
    assert.equal(state.x.pressure, pressure)
    assert.equal(state.x.wheel, wheel)
  }

  audio.program(patch)
  audio.bend(2)
  audio.pressure(0.73)
  audio.wheel(0.09)
  audio.attach(send)
  await audio.hit({ id: 'first', key: 60, v: 100 })
  check(1, 62, 0.73, 0.09)

  inbox.receive({ type: 'materials', items: [recording('large', 160000)] })
  audio.program(patch, '', { restart: true })
  await audio.hit({ id: 'next', key: 65, v: 100 })
  await audio.keyTuning('next', -2)
  await audio.keyPressure('next', 0.35)
  await audio.keyTuning('next', 0.625)
  await audio.keyPressure('next', 0.92)
  check(1, 62, 0.73, 0.09)
  assert.equal(run.info().notePressure, 0.73)
  audio.bend(-1)
  audio.pressure(0.25)
  audio.wheel(0.92)
  check(1, 59, 0.25, 0.92)
  check(2, 64.625, 0.25, 0.92)
  assert.equal(run.info().notePressure, 0.92)
  assert.deepEqual(errors, [])
})

test('a queued chord keeps the finger on the bass ahead of a pedalled key', async () => {
  const { send, inbox, render, errors } = player()
  const audio = playback({ started: true }, { update() {}, error: assert.fail })
  const patch = build('Pedal')
  patch.main.voices = 2
  addPart(patch, 'osc', 'Bass', '', {}, { pan: -100, s: 100, r: 1 }).keyHigh = 48
  addPart(patch, 'osc', 'Top', '', {}, { pan: 100 }).keyLow = 49
  inbox.receive({ type: 'materials', items: [recording('long', 160000)] })
  audio.program(patch)
  audio.attach(send)
  await audio.hit({ id: 'bass', key: 40, v: 90 })
  await audio.hit({ id: 'top', key: 60, v: 94 })
  await audio.keySustain('top')
  for (let i = 0; i < 4; i++) render()
  await audio.hit({ id: 'third', key: 64, v: 84 })
  audio.off('top')
  render()
  assert.ok(render().some((x) => Math.abs(x) > 0.01))
  audio.off('bass')
  render()
  assert.ok(render().every((x) => Math.abs(x) < 1e-5))
  assert.deepEqual(errors, [])
})

test('panic, releases and a stopped preview do not leave queued attacks behind', () => {
  for (const stop of [{ type: 'panic' }, { type: 'release' }, { type: 'off', id: 'queued' }]) {
    const { inbox, render, send, run, errors } = player()
    send({ type: 'program', patch: library.get('sunroom').open().patch, revision: 1 })
    render()
    inbox.receive({ type: 'materials', items: [recording('new', 207777)] })
    send({ type: 'loop', play: true })
    send({ type: 'on', id: 'queued', key: 50, v: 100 })
    render()
    send(stop)
    if (stop.type !== 'panic') send({ type: 'loop', play: false })
    for (let i = 0; i < 10; i++) assert.ok(render().every((s) => s === 0))
    assert.equal(run.info().count, 0)
    assert.deepEqual(errors, [])
  }
})

test('a cut, stop or new patch cancels a tap still waiting for its first block', () => {
  const patch = library.get('init').open().patch
  for (const stop of ['cut', 'panic', 'release', 'program']) {
    const { send, render, errors } = player()
    send({ type: 'program', patch })
    send({ type: 'on', id: 'tap', key: 60, v: 100, startupFrame: 0 })
    send({ type: 'off', id: 'tap', cut: stop === 'cut', startupFrame: 1200 })
    if (stop === 'program') send({ type: stop, patch, restart: true })
    else if (stop !== 'cut') send({ type: stop })
    for (let i = 0; i < 3; ++i)
      assert.ok(
        render().every((v) => !v),
        stop
      )
    assert.deepEqual(errors, [])
  }
})

test('recordings share one copy budget while unrelated releases stay immediate', () => {
  const events = [],
    wrote = [],
    errors = []
  const inbox = delivery(
    {
      message: (m) => events.push(m),
      upload: ([, row], offset, n) => wrote.push([row.samples.length, offset, n])
    },
    (m) => errors.push(m)
  )
  inbox.receive({
    type: 'materials',
    items: [recording('first', 14000), recording('last', 177000)]
  })
  inbox.receive({ type: 'on', handle: 3 })
  inbox.receive({ type: 'on', handle: 4 })
  inbox.advance()
  assert.equal(wrote.length, 2)
  assert.equal(wrote[0][2] + wrote[1][2], 65536)
  inbox.receive({ type: 'off', handle: 3 })
  assert.deepEqual(events, [{ type: 'off', handle: 3 }])
  inbox.advance()
  inbox.advance()
  assert.deepEqual(events, [
    { type: 'off', handle: 3 },
    { type: 'on', handle: 4 }
  ])
  assert.deepEqual(wrote.at(-1), [177000, 117072, 59928])
  assert.deepEqual(errors, [])
})

test('a full cache drops unused audio, keeps live takes and can reload an evicted take', () => {
  const run = runtime(wasmModule(), 48000, nodeIds)
  const trace = []
  const encode = encodeTo((m) => {
    const ids = m.items?.map(([key]) => new TextDecoder().decode(key))
    trace.push(ids ?? (m.type === 'forget' ? '-' + new TextDecoder().decode(m.key) : m.type))
    run.message(m)
  })
  const patch = build('Large takes')
  const part = addPart(patch, 'take', 'Test', '', { asset: { id: 'first' } })
  const other = addSource(patch, part, 'take', { asset: { id: 'shared' } })
  const take = part.sources[0]
  const data = { rate: 192000, samples: new Float32Array(1200000) }
  for (const id of ['first', 'shared', 'later']) media.frames.set(id, data)

  try {
    encode({ type: 'program', patch })
    for (const id of ['later', 'first']) {
      take.asset = { id }
      encode({ type: 'panel', patch, changes: [{ id: take.id, key: 'asset', value: { id } }] })
      encode({ type: 'program', patch })
    }
    assert.equal(other.asset.id, 'shared')
    assert.deepEqual(trace, [
      ['first', 'shared'],
      'program',
      '-first',
      ['later'],
      'panel',
      'program',
      '-later',
      ['first'],
      'panel',
      'program'
    ])
  } finally {
    for (const id of ['first', 'shared', 'later']) media.frames.delete(id)
  }
})

test('a release during a live edit reaches the playing key before the new sound takes over', () => {
  const { run, send, errors, render } = player()
  const reference = runtime(wasmModule(), 48000, nodeIds)
  const direct = encodeTo(reference.message)
  const left = new Float32Array(128)
  const right = left.slice()
  const compare = () => {
    reference.render(left, right)
    assert.deepEqual(render(), left)
  }
  const patch = library.get('sunroom').open().patch
  for (const post of [send, direct]) {
    post({ type: 'program', patch, revision: 1 })
    post({ type: 'on', id: 'key', key: 55, v: 102 })
  }
  for (let i = 0; i < 8; i++) compare()
  assert.equal(run.info().count, 1)
  const edit = { type: 'program', patch, revision: 2 }
  send(edit)
  compare()
  for (const post of [send, direct]) post({ type: 'off', id: 'key', cut: true })
  compare()
  assert.equal(run.info().revision, 1)
  direct(edit)
  for (let i = 0; i < 8; i++) compare()
  assert.equal(run.info().revision, 2)
  assert.equal(run.info().count, 0)
  assert.deepEqual(errors, [])
})

test('a burst prepares one graph per block and keeps attacks with their new sound', () => {
  const { render, run, send, errors } = player()
  for (let i = 1; i <= 3; i++) {
    const patch = library.get(['init', 'sunroom', 'crowded'][i - 1]).open().patch
    send({ type: 'program', patch, restart: true, revision: i })
    for (let n = 0; n < i; n++) send({ type: 'on', id: 'key' + n, key: 45 + n, v: 100 })
  }

  for (let i = 1; i <= 3; i++) {
    assert.ok(render().some((x) => x !== 0))
    assert.equal(run.info().revision, i)
    assert.equal(run.info().count, i)
  }
  assert.deepEqual(errors, [])
})

test('a failed edit names its control and leaves the next recording usable', () => {
  const { inbox, send, errors, render, run } = player()
  send({ type: 'program', patch: library.get('init').open().patch, revision: 1 })
  render()
  inbox.receive({ type: 'panel', changes: [{ target: 98765, index: 42, local: 0, value: 1 }] })
  assert.deepEqual(errors, ['Invalid setting n98765 / 42'])
  inbox.receive({ type: 'materials', items: [recording('invalid', 1)] })
  send({ type: 'program', patch: library.get('hold').open().patch, revision: 2 })
  for (let i = 0; i < 5; ++i) render()
  assert.equal(run.info().revision, 2)
  assert.deepEqual(errors, ['Invalid setting n98765 / 42', 'Invalid recording'])
})
