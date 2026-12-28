'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { wasmModule, documents } = require('./setup.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart } = require('../../src/editor/model/compose.js')
const { runtime } = require('../../src/host/wasm/runtime.js')
const { delivery } = require('../../src/host/wasm/delivery.js')
const { encodeTo } = require('../../src/host/wasm/messages.js')
const { packer } = require('../../src/host/wasm/pack.js')
const { tableQueue } = require('../../src/host/web/tables.js')
const { nodeIds } = require('../../src/knf/patch/catalog.js')

function fixture(blend) {
  const patch = build('Cycles')
  const part = addPart(patch, 'table', 'Test', '', { seek: 48, row: 42, warp: 25 })
  const model = part.sources[0]
  let state = 17
  const random = () => {
    state = Math.imul(1664525, state) + 1013904223
    return (0.4 * (state >>> 0)) / 2 ** 32 - 0.2
  }
  model.cycles = {
    blend,
    rows: Array.from({ length: 4 }, (_, j) => ({
      at: j / 3,
      frames: Array.from({ length: 5 }, (_, k) => ({
        at: k / 4,
        samples: Array.from(
          { length: 1024 },
          (_, i) => 0.5 * Math.sin((2 * Math.PI * i) / 1024 + k + 2 * j) + random()
        )
      }))
    }))
  }
  return { patch, model }
}

function endpoint(announce) {
  const player = runtime(wasmModule(), 48000, nodeIds, announce)
  const left = new Float32Array(128)
  const right = left.slice()
  function sound() {
    player.render(left, right)
    return [left, right]
  }
  return { player, sound }
}

test('streamed frames match direct playback through edits and a/b switches', () => {
  const target = endpoint()
  const inbox = delivery(target.player, assert.fail)
  const reference = endpoint()
  const direct = encodeTo(reference.player.message)
  const pack = packer(wasmModule())
  const todo = []
  const sizes = []
  const queue = encodeTo(inbox.receive, (source) => {
    const ticket = sizes.push(0)
    todo.push({ ticket, source })
    return { ticket }
  })

  function send(change) {
    direct(change)
    queue(change)
    for (let { ticket, source } of todo) {
      for (;;) {
        const packet = pack(source)
        source = null
        sizes[ticket - 1] += packet.data.length
        inbox.receive({ type: 'prepared', ticket, ...packet })
        inbox.advance()
        if (packet.final) break
      }
    }
    todo.length = 0
    for (let i = 0; i < 12; ++i) inbox.advance()
  }

  function compare() {
    for (let i = 0; i < 6; ++i) {
      const rendered = target.sound()
      assert.deepEqual(rendered, reference.sound())
      assert.ok(rendered[0].some((v) => v))
    }
  }

  const a = fixture('spectral')
  const b = fixture('aligned')
  a.model.cycles.group = [6, 9]
  send({ type: 'program', patch: a.patch, revision: 1 })
  send({ type: 'listen', id: a.model.id, band: 'tableGroup' })
  send({ type: 'on', id: 'press', key: 44, v: 103 })
  compare()

  const frames = a.model.cycles.rows[1].frames
  const draw = () =>
    send({
      type: 'panel',
      changes: [
        { id: a.model.id, key: 'seek', value: 51 },
        { id: a.model.id, key: 'cycles', value: a.model.cycles }
      ]
    })
  frames[2].at = 0.47
  draw()
  compare()
  frames[2].samples[0] += 0.1
  draw()
  compare()
  assert.ok(sizes[1] < 2048 && sizes[2] < sizes[0] / 4)

  // Changing only the range still needs a new set of prepared bands.
  a.model.cycles.group = [1, 17]
  send({ type: 'program', patch: a.patch, revision: 2 })
  compare()
  send({ type: 'listen', id: '' })
  for (const [i, patch] of [b.patch, a.patch, a.patch].entries()) {
    send({ type: 'program', patch, revision: i + 3 })
    assert.equal(target.player.info().revision, i + 3)
    compare()
  }
  assert.equal(sizes.length, 6)
})

test('compact edit checks validate inactive frames, mixed lengths and malformed values', () => {
  const a = fixture('step')
  const b = fixture('spectral')
  const file = { format: 'KNF A/B', version: 1, active: 0, sides: [a.patch, b.patch] }
  const check = () => documents.checkEdit(file, [])
  check()
  const frame = b.model.cycles.rows[2].frames[1]
  const samples = frame.samples
  for (const bad of [samples.slice(1), samples.slice(0, 512), samples.map(() => 2)]) {
    frame.samples = bad
    assert.throws(check)
  }
  frame.samples = samples
  for (const bad of [null, '1', NaN]) {
    frame.samples[7] = bad
    assert.throws(check)
  }
  frame.samples[7] = 0
  for (const bad of [null, 1, [], [3], [0, 0], [8, 2], [1, 512], [1.5, 8], [1, 2, 3]]) {
    b.model.cycles.group = bad
    assert.throws(check)
    assert.throws(() => documents.open(file))
  }
  b.model.cycles.group = [511, 511]
  check()
  documents.open(file)
})

test('worker fallback observes queue order and keeps a released key silent', () => {
  const { patch } = fixture('spectral')
  let tasks
  const target = endpoint((m) => {
    if (m.type === 'consumed') tasks.consumed()
  })
  const inbox = delivery(target.player, assert.fail)
  const timers = []
  const surface = {
    Worker: class {
      constructor() {
        throw Error('worker unavailable')
      }
    },
    setTimeout(f) {
      timers.push(f)
    }
  }
  tasks = tableQueue(wasmModule(), 'x', inbox.receive, surface)
  const send = encodeTo(inbox.receive, tasks.prepare)
  send({ type: 'program', patch, revision: 1 })
  send({ type: 'on', id: 'tap', key: 44, v: 90 })
  send({ type: 'off', id: 'tap' })
  send({ type: 'program', patch: fixture('step').patch, revision: 2 })

  for (let i = 0; i < 64; ++i) {
    timers.shift()?.()
    inbox.advance()
    assert.ok(target.sound()[0].every((v) => v === 0))
  }
  assert.equal(target.player.info().revision, 2)
  assert.equal(timers.length, 0)
  tasks.close()
})

test('only consecutive redraws of the same pending table can collapse', () => {
  const { patch, model } = fixture('spectral')
  const delivered = []
  const tasks = tableQueue(wasmModule(), '', assert.fail, { setTimeout() {} })
  const send = encodeTo((message) => delivered.push(message.type), tasks.prepare)
  const redraw = () =>
    send({
      type: 'panel',
      changes: [{ id: model.id, key: 'cycles', value: model.cycles }]
    })

  send({ type: 'program', patch })
  for (let i = 0; i < 12; ++i) {
    model.cycles.rows[0].frames[0].samples[0] = i / 12
    redraw()
  }
  send({ type: 'on', id: 'hit', key: 43, v: 121 })
  redraw()
  assert.deepEqual(delivered, ['program', 'panel', 'on', 'panel'])
  tasks.close()
})
