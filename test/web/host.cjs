'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const M = require('./setup.cjs')
require('../../web/midi.js')
require('../../web/audio.js')

test('MIDI disconnect releases just that input, even with the same key on another port', async () => {
  const inputs = new Map()
  const access = { inputs }
  const log = []
  const input = M.midiInput(
    {
      press: (...args) => log.push(['on', ...args]),
      release: (id) => log.push(['off', id]),
      pressure: (value) => log.push(['pressure', value]),
      bend: (value) => log.push(['bend', value])
    },
    async () => access
  )

  const first = { id: 'a' },
    second = { id: 'b' }
  inputs.set('a', first)
  assert.equal(await input.toggle(), 1)
  inputs.set('b', second)
  access.onstatechange()
  first.onmidimessage({ data: [0x92, 48, 63] })
  second.onmidimessage({ data: [0x92, 48, 100] })
  second.onmidimessage({ data: [0x91, 48, 99] })
  second.onmidimessage({ data: [0x91, 48, 0] })
  inputs.delete('a')
  access.onstatechange()
  assert.equal(first.onmidimessage, null)
  assert.deepEqual(log, [
    ['on', 'midia/1', 48, 63, 3],
    ['on', 'midib/1', 48, 100, 3],
    ['on', 'midib/2', 48, 99, 2],
    ['off', 'midib/2'],
    ['off', 'midia/1']
  ])

  second.onmidimessage({ data: [0xd2, 72] })
  second.onmidimessage({ data: [0xe2, 0, 96] })
  assert.equal(await input.toggle(), 0)
  assert.equal(second.onmidimessage, null)
  assert.equal(access.onstatechange, null)
  assert.deepEqual(log.slice(5), [
    ['pressure', 72],
    ['bend', 1],
    ['off', 'midib/1'],
    ['bend', 0],
    ['pressure', 0]
  ])
})

function processor(postMessage, initial = []) {
  let Processor
  const context = {
    AudioWorkletProcessor: class {
      port = { postMessage }
    },
    registerProcessor(name, impl) {
      Processor = impl
    },
    sampleRate: 48000,
    currentFrame: 0
  }
  vm.runInNewContext(M.processorCode(), context)
  const node = new Processor(M.workletOptions(initial))
  const render = node.process.bind(node)
  node.process = (ins, outs) => {
    const running = render(ins, outs)
    context.currentFrame += outs[0][0].length
    return running
  }
  return node
}

test('the shipped worklet plays its first quantum and a later live edit with the same player', () => {
  const messages = []
  const initial = []
  const encode = M.encodeTo((data) => initial.push(data))
  const patch = M.library.get('glass').open().patch
  const start = [
    { type: 'program', patch, restart: true },
    { type: 'on', id: 'held', key: 60, v: 100 }
  ]
  start.forEach(encode)
  const node = processor((data) => messages.push(data), initial)
  const comparison = M.engine(48000)
  start.forEach(comparison.message)
  function compare(frames) {
    const pair = () => [new Float32Array(frames), new Float32Array(frames)]
    const expected = pair()
    const actual = pair()
    comparison.render(...expected)
    assert.equal(node.process([], [actual]), true)
    assert.deepEqual(actual, expected)
    assert.ok(actual[0].some((v) => v !== 0))
  }
  compare(128)
  assert.equal(messages[0].type, 'meters')
  assert.deepEqual(M.monitor(M.nodeIds).status(messages[0].frame), comparison.info())
  const change = { type: 'panel', changes: [{ id: patch.parts[0].amp.id, key: 'a', value: 32 }] }
  encode(change)
  node.port.onmessage({ data: initial.at(-1) })
  comparison.message(change)
  compare(153)
  assert.equal(
    messages.find((m) => m.type === 'error'),
    undefined
  )
})

test('a busy editor can miss meters without missing strikes or holding up the player', () => {
  const pending = []
  const heard = []
  const node = processor((packet, transfer) => {
    const data = structuredClone(packet, { transfer })
    if (data.type === 'meters') pending.push(data)
    else port.onmessage({ data })
  })
  let returned
  const port = {
    postMessage(message, transfer) {
      const data = structuredClone(message, { transfer })
      if (data.type === 'meters') returned = data.frame
      node.port.onmessage({ data })
    }
  }
  const send = M.workletPort(port, (m) => heard.push(m))
  const { patch } = M.library.get('kit').open()
  const out = [[new Float32Array(128), new Float32Array(128)]]
  const render = () => node.process([], out)
  const strike = (id) => send({ type: 'on', key: patch.pads[0].key, id, v: 80 })

  send({ type: 'program', patch, restart: true, revision: 8 })
  strike('first')
  render()
  strike('second')
  for (let i = 0; i < 40; i++) render()
  assert.equal(pending.length, 1)
  assert.deepEqual(
    heard.map((m) => m.id),
    ['first', 'second']
  )
  assert.ok(out[0][0].some((x) => x !== 0))

  const first = pending.shift()
  port.onmessage({ data: first })
  assert.equal(heard.at(-1).count, 1)
  assert.equal(heard.at(-1).revision, 8)
  assert.equal(first.frame.byteLength, 0)
  assert.ok(returned.byteLength > 0)
  render()
  assert.equal(returned.byteLength, 0)
  assert.equal(pending.length, 1)
  port.onmessage({ data: pending.shift() })
  assert.equal(heard.at(-1).count, 2)
  // reading the peak consumes it. a second read sees the same controls.
  assert.ok(heard.at(-1).peak > 0)
  assert.deepEqual({ ...heard.at(-1), peak: 0 }, structuredClone(node.player.info()))
})

test('the sample transfer returns its buffer after the last block and reuses just the required range', () => {
  const large = new Float32Array(100000).fill(0.3)
  const small = new Float32Array(21003).fill(0.1)
  M.media.frames.set('long', { samples: large, rate: 48000 })
  M.media.frames.set('clip', { samples: small, rate: 48000 })

  try {
    const messages = [],
      copies = []
    let spare
    const port = {
      postMessage(data, transfer) {
        if (data.items) copies.push(data.items[0][1].samples)
        node.port.onmessage({ data: structuredClone(data, { transfer }) })
      }
    }
    const node = processor((packet, transfer) => {
      const data = structuredClone(packet, { transfer })
      if (data.type === 'spare') spare = data.buffer
      port.onmessage({ data })
    })
    const send = M.workletPort(port, (m) => messages.push(m))
    const out = [[new Float32Array(128), new Float32Array(128)]]
    const patch = M.build('Takes')
    const [source] = M.addPart(patch, 'take', 'Layer', '', { asset: { id: 'long' } }).sources
    send({ type: 'program', patch, restart: true })
    node.process([], out)
    assert.equal(spare, undefined)
    node.process([], out)
    assert.equal(spare.byteLength, large.byteLength)

    source.asset = { id: 'clip' }
    send({ type: 'panel', patch, changes: [{ id: source.id, key: 'asset', value: source.asset }] })
    assert.equal(copies[1].buffer, spare)
    assert.equal(spare.byteLength, 0)
    node.process([], out)
    assert.equal(spare.byteLength, large.byteLength)
    assert.deepEqual(new Float32Array(spare, 0, small.length), small)
    assert.equal(large.length, 100000)
    assert.equal(large[0], Math.fround(0.3))
    assert.equal(small.length, 21003)
    assert.deepEqual(
      messages.map((m) => m.type),
      ['tick']
    )
  } finally {
    M.media.frames.delete('long')
    M.media.frames.delete('clip')
  }
})

test('a live sample swap sends just the new recording once to each player', () => {
  const patch = M.library.get('hold').open().patch
  const take = patch.parts.flatMap((p) => p.sources).find((m) => m.kind === 'take')
  const sample = 'deepTap'
  const messages = []
  const send = M.encodeTo((m) => messages.push(m))
  send({ type: 'program', patch })
  const original = messages[0].items.length
  assert.equal(original, M.media.active(patch).length)
  assert.equal(messages[1].type, 'program')

  for (const id of [sample, take.asset.id, sample]) {
    send({ type: 'panel', changes: [{ id: take.id, key: 'asset', value: { id } }] })
  }
  assert.deepEqual(
    messages.slice(2).map((m) => m.type),
    ['materials', 'panel', 'panel', 'panel']
  )
  const decode = (bytes) => new TextDecoder().decode(bytes)
  const [[key, frames]] = messages[2].items
  assert.equal(decode(key), sample)
  assert.equal(frames, M.media.frames.get(sample))
  for (const index of [3, 5]) {
    assert.deepEqual(JSON.parse(decode(messages[index].changes[0].drawing)), { id: sample })
  }
})

test('raw keys follow the player’s velocity split while a direct pad chooses its stroke', () => {
  const patch = M.library.get('kit').open().patch
  const pad = patch.pads[0]
  pad.note = 60
  pad.altMax = 62
  const hits = []
  const player = M.engine(48000, (message) => hits.push(message))
  const send = player.message
  send({ type: 'program', patch, restart: true })
  send({ type: 'on', id: 'quiet', key: pad.key, v: 62 })
  send({ type: 'on', id: 'loud', key: pad.key, v: 63 })
  send({ type: 'on', id: 'unknown', key: 0, v: 64 })
  send({ type: 'on', id: 'manual', key: pad.key, v: 31, pad: pad.id, alt: false })
  assert.deepEqual(
    hits.map((h) => [h.id, h.key, h.pad, h.alt]),
    [
      ['quiet', 60, pad.id, true],
      ['loud', 60, pad.id, false],
      ['manual', 60, pad.id, false]
    ]
  )
})

test('A sustained retrigger and the live key release independently, including on disconnect', () => {
  const log = []
  const send = M.midiPort('keys', {
    press: (...values) => log.push(['on', ...values]),
    release: (id, cut) => log.push([cut ? 'cut' : 'off', id]),
    bend: (value) => log.push(['bend', value]),
    pressure: (value) => log.push(['pressure', value])
  })
  send(0x90, 60, 94)
  send(0xb0, 64, 127)
  send(0x80, 60, 0)
  send(0x90, 60, 115)
  send(0x91, 64, 65)
  send(0x91, 64, 0)
  send(0xb0, 64, 0)
  send(0xb0, 120, 0)
  send(0x90, 63, 84)
  send(0xb0, 64, 127)
  send(0x90, 63, 0)
  send(-1)
  assert.deepEqual(log, [
    ['on', 'midikeys/1', 60, 94, 1],
    ['on', 'midikeys/2', 60, 115, 1],
    ['on', 'midikeys/3', 64, 65, 2],
    ['off', 'midikeys/3'],
    ['off', 'midikeys/1'],
    ['cut', 'midikeys/2'],
    ['on', 'midikeys/4', 63, 84, 1],
    ['off', 'midikeys/4']
  ])
})

test('ending an audition while the web player is waking cancels its unsent strike', async () => {
  const messages = []
  const { promise, resolve } = Promise.withResolvers()
  const audio = M.playback(
    { wake: () => promise, started: true },
    { update() {}, error: assert.fail }
  )
  const original = M.library.get('init').open().patch
  const candidate = M.library.get('relay').open().patch
  audio.program(original, original.parts[0].id)
  audio.listen(original.parts[0].sources[0].id)
  audio.audition(candidate)
  const on = audio.hit({ id: 'first', key: 52, v: 86 })
  audio.attach((packet) => messages.push(packet))
  assert.equal(messages[0].patch, candidate)
  audio.audition(null)
  resolve()
  await on
  assert.ok(!messages.some((m) => m.type === 'on'))
  const active = messages.findLast((m) => m.type === 'program')
  assert.equal(active.patch, original)
  assert.equal(active.solo, original.parts[0].id)
  assert.equal(messages.at(-1).id, original.parts[0].sources[0].id)
})

test('accepting a trial switches directly to the new document on the playing clock', () => {
  const messages = []
  const audio = M.playback({ started: true }, { update() {}, error: assert.fail })
  audio.attach((m) => messages.push(m))
  const a = M.library.get('relay').open().patch
  const b = M.library.get('linden').open().patch
  const patch = M.patternFit(a, b).build().patch
  audio.program(a)
  audio.audition(patch, true)
  audio.program(patch, '', { replace: true })
  const graphs = messages.filter((m) => m.type === 'program')
  assert.deepEqual(
    graphs.map((m) => m.patch),
    [a, patch, patch]
  )
  assert.equal(graphs.at(-1).restart, false)
  assert.ok(!('audition' in graphs.at(-1)))
  assert.equal(messages.at(-1).id, '')
})

test('arranging, undo and redo send only the grid and keep new events editable', () => {
  const packets = []
  const audio = M.playback({ started: true }, { update() {}, error: assert.fail })
  audio.attach(M.encodeTo((m) => packets.push(m)))
  const { patch } = M.library.get('crowded').open()
  const s = new M.Session(patch, (type, change) => {
    if (type === 'structure') audio.program(s.p, '', change)
  })
  audio.program(s.p)
  packets.length = 0
  let hit
  audio.value(s.p.main, 'level', -12)
  s.arrange('New step', (p) => (hit = M.addEvent(p, 1, { key: 105 })))
  s.undo()
  s.undo(true)
  audio.value(hit, 'v', 87)
  audio.flush()
  assert.deepEqual(
    packets.map((m) => m.type),
    ['panel', 'phrase', 'phrase', 'phrase', 'panel']
  )
  const grid = JSON.parse(new TextDecoder().decode(packets[1].data))
  assert.deepEqual(grid, { steps: s.p.seq.steps, events: s.p.seq.events })
  assert.equal(packets[0].changes[0].value, -12)
  assert.equal(packets.at(-1).changes[0].target, Number(hit.id.slice(1)))
  assert.equal(packets.at(-1).changes[0].value, 87)
})
