'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { wasmModule } = require('./setup.cjs')
const { runtime } = require('../../src/host/wasm/runtime.js')
const { encodeTo } = require('../../src/host/wasm/messages.js')
const { nodeIds } = require('../../src/knf/patch/catalog.js')
const { build, partials } = require('../../src/editor/model/create.js')
const { copy } = require('../../src/editor/model/patch.js')
const { addPart, addSource, addPad, insert } = require('../../src/editor/model/compose.js')

function spectrum() {
  const bank = partials(96)
  bank.points = [0, 0.3, 0.7, 1].map((at) => ({ ...copy(bank.points[0]), at }))
  return bank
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
