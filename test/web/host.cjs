'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { register } = require('../../src/host/web/worklet.js')
const { library, engine } = require('./setup.cjs')
const { addPad, addPart, addEvent, insert } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { media } = require('../../src/editor/model/material.js')
const { patternFit } = require('../../src/editor/model/pattern_fit.js')
const { Session } = require('../../src/editor/model/session.js')
const { monitor } = require('../../src/host/monitor.js')
const { playback } = require('../../src/host/playback.js')
const { encodeTo } = require('../../src/host/wasm/messages.js')
const { midiPort } = require('../../src/host/wasm/midi.js')
const { host, workletOptions, workletPort } = require('../../src/host/web/audio.js')
const { midiInput } = require('../../src/host/web/midi.js')
const { nodeIds } = require('../../src/knf/patch/catalog.js')

test('MIDI disconnect releases just that input, even with the same key on another port', async () => {
  const inputs = new Map()
  const access = { inputs }
  const log = []
  const input = midiInput(
    {
      press: (...args) => log.push(['on', ...args]),
      release: (id) => log.push(['off', id]),
      wheel: (value) => log.push(['wheel', value]),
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

  second.onmidimessage({ data: [0xb2, 1, 107] })
  second.onmidimessage({ data: [0xd2, 72] })
  second.onmidimessage({ data: [0xe2, 0, 96] })
  assert.equal(await input.toggle(), 0)
  assert.equal(second.onmidimessage, null)
  assert.equal(access.onstatechange, null)
  assert.deepEqual(log.slice(5), [
    ['wheel', 107],
    ['pressure', 72],
    ['bend', 1],
    ['off', 'midib/1'],
    ['bend', 0],
    ['pressure', 0],
    ['wheel', 0]
  ])
})

test('unplugging releases only the expression controls last moved by that input', async () => {
  const a = { id: 'a' }
  const b = { id: 'b' }
  const access = {
    inputs: new Map([
      ['a', a],
      ['b', b]
    ])
  }
  const values = {}
  const input = midiInput(
    {
      bend: (v) => (values.bend = v),
      pressure: (v) => (values.pressure = v),
      wheel: (v) => (values.wheel = v)
    },
    async () => access
  )
  await input.toggle()
  a.onmidimessage({ data: [0xe0, 0, 96] })
  a.onmidimessage({ data: [0xd0, 80] })
  b.onmidimessage({ data: [0xd0, 42] })
  b.onmidimessage({ data: [0xb0, 1, 58] })
  assert.deepEqual(values, { bend: 1, pressure: 42, wheel: 58 })

  access.inputs.delete('a')
  access.onstatechange()
  assert.deepEqual(values, { bend: 0, pressure: 42, wheel: 58 })
  access.inputs.delete('b')
  access.onstatechange()
  assert.deepEqual(values, { bend: 0, pressure: 0, wheel: 0 })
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
  register(context)
  const node = new Processor(workletOptions(initial))
  const render = node.process.bind(node)
  node.process = (ins, outs) => {
    const running = render(ins, outs)
    context.currentFrame += outs[0][0].length
    return running
  }
  return node
}

test('Capture returns the played signal even across uneven blocks and a partial last block', async () => {
  const initial = []
  const send = encodeTo((m) => initial.push(m))
  send({ type: 'program', patch: library.get('sunroom').open().patch, restart: true })
  send({ type: 'on', id: 'held', key: 60, v: 98 })
  const node = processor((data, transfer) => {
    if (data.type === 'capture') audio.receive(structuredClone(data, { transfer }))
  }, initial)
  const audio = playback(
    {
      sampleRate: 48000,
      capture(id, samples, recent) {
        const packet = { type: 'capture', id, samples, recent }
        const data = structuredClone(packet, { transfer: samples ? [samples.buffer] : [] })
        node.port.onmessage({ data })
      }
    },
    { error: assert.fail }
  )
  function render(frames) {
    const l = new Float32Array(frames)
    const r = new Float32Array(frames)
    node.process([], [[l, r]])
    return l.map((sample, i) => (sample + r[i]) * 0.5)
  }
  const before = render(79)
  const kept = audio.capture.start()
  await Promise.resolve()
  const expected = new Float32Array([...render(65), ...render(191)])
  audio.capture.stop()
  const after = render(11)
  assert.ok(expected.some((v) => v !== 0))
  assert.deepEqual(await kept, { rate: 48000, samples: expected })
  const recent = await audio.capture.recent()
  assert.deepEqual(recent.samples, new Float32Array([...before, ...expected, ...after]))
  assert.deepEqual(await audio.capture.recent(), recent)
  const count = require('../../src/knf/patch/catalog.js').limits.recentSeconds * 48000
  const bars = render(count + 177)
  assert.deepEqual((await audio.capture.recent()).samples, bars.slice(-count))
  const more = render(305)
  const end = await audio.capture.recent()
  assert.deepEqual(end.samples.slice(-more.length), more)
  assert.deepEqual(end.samples.slice(0, -more.length), bars.slice(-(count - more.length)))
  const short = new Float32Array(43)
  let full
  node.port.postMessage = (m) => {
    if (m.type === 'capture') full = m.samples
  }
  node.port.onmessage({ data: { type: 'capture', id: 5, samples: short } })
  assert.deepEqual(render(64).slice(0, 43), full)
})

test('Catch separates short headphone taps and drops the handover from the previous sound', () => {
  const patch = build('Listen')
  const part = addPart(patch, 'osc')
  const initial = []
  const encode = encodeTo((data) => initial.push(data))
  encode({ type: 'program', patch, restart: true })
  encode({ type: 'on', id: 'held', key: 60, v: 110 })
  let samples
  const node = processor((m) => {
    if (m.type === 'capture') samples = m.samples
  }, initial)
  function render(frames) {
    const left = new Float32Array(frames)
    const right = new Float32Array(frames)
    node.process([], [[left, right]])
    return left.map((v, i) => (v + right[i]) / 2)
  }
  function recent() {
    const data = { type: 'capture', id: 1, samples: new Float32Array(48000), recent: true }
    node.port.onmessage({ data })
    return samples
  }
  function select(type, id) {
    encode({ type, id, band: '' })
    node.port.onmessage({ data: initial.at(-1) })
  }
  render(4096)
  for (const id of [part.sources[0].id, part.amp.id]) {
    select('listen', id)
    render(64)
    assert.equal(recent().length, 0)
    const held = render(799)
    const clip = recent()
    assert.ok(clip.length > 512 && clip.length < held.length)
    assert.deepEqual(clip, held.slice(-clip.length))
  }
  select('listen', '')
  select('solo', part.id)
  render(512)
  assert.ok(recent().length > 0 && recent().length < 512)
  select('solo', '')
  assert.equal(recent().length, 4096 + 2 * (64 + 799) + 512)
})

test('the shipped worklet plays its first quantum and a later live edit with the same player', () => {
  const messages = []
  const initial = []
  const encode = encodeTo((data) => initial.push(data))
  const patch = library.get('sunroom').open().patch
  const start = [
    { type: 'program', patch, restart: true },
    { type: 'on', id: 'held', key: 60, v: 100 }
  ]
  start.forEach(encode)
  const node = processor((data) => messages.push(data), initial)
  const comparison = engine(48000)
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
  assert.deepEqual(monitor(nodeIds).status(messages[0].frame), comparison.info())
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

test('sweeping a band compares the filter input and output without disturbing the running mix', () => {
  const patch = build('Sweep')
  const part = addPart(patch, 'osc', 'Sine', '', { shape: 0, level: 50 }, { a: 0.1, s: 100 })
  const stage = insert(patch, part, 'filter', { cut: 70, key: 0, q: 0 })
  const source = engine(48000),
    reference = engine(48000)
  for (const audio of [source, reference]) {
    audio.message({ type: 'program', patch, restart: true })
    audio.message({ type: 'on', id: 'held', key: 69, v: 110 })
  }
  const play = (band, hz) => {
    source.message({ type: 'listen', id: band ? stage.id : '', band, index: hz })
    function render(engine) {
      const left = new Float32Array(6400),
        right = new Float32Array(left.length)
      engine.render(left, right)
      return left.slice(-2400)
    }
    const heard = render(source),
      control = render(reference)
    if (!band) assert.deepEqual(heard, control)
    return Math.hypot(...heard) / Math.sqrt(heard.length)
  }

  const dry = play('input')
  const octave = play('frequencyIn', 880)
  const centre = play('frequencyIn', 440)
  const filtered = play('frequency', 440)
  const original = play('')
  assert.ok(dry > 0.01)
  assert.ok(octave < dry / 50)
  assert.ok(Math.abs(centre / dry - 1) < 0.05)
  assert.ok(filtered < centre / 25)
  assert.ok(Math.abs(filtered / original - 1) < 0.05)
})

test('one watched filter sends its played input and output without changing the mix', () => {
  const heard = []
  const node = processor((packet, transfer) => {
    port.onmessage({ data: structuredClone(packet, { transfer }) })
  })
  const port = {
    postMessage(message, transfer) {
      node.port.onmessage({ data: structuredClone(message, { transfer }) })
    }
  }
  const send = workletPort(port, (m) => heard.push(m))
  const reference = engine(48000)
  const patch = library.get('soot').open().patch
  const [edge] = patch.parts[0].fx
  const low = insert(patch, patch.parts[0], 'filter', { cut: 45, q: 0, key: 0 })
  for (const message of [
    { type: 'program', patch, restart: true },
    { type: 'on', id: 'held', key: 45, v: 115 },
    { type: 'pressure', value: 1 }
  ]) {
    send(message)
    reference.message(message)
  }
  function play() {
    const pair = () => [new Float32Array(127), new Float32Array(127)]
    const expected = pair(),
      actual = pair()
    for (let i = 0; i < 52; ++i) {
      reference.render(...expected)
      node.process([], [actual])
      assert.deepEqual(actual, expected)
    }
    return heard.at(-1).spectrum
  }
  assert.equal(play(), undefined)
  send({ type: 'focus', first: edge.id, last: edge.id })
  const { input, output, inputHz, outputHz, first, last } = play()
  assert.equal(first, edge.id)
  assert.equal(last, edge.id)
  const at = (hz) => Math.round((Math.log(hz / 20) / Math.log(1000)) * (input.length - 1))
  const octave = (values) => values[at(220)] / values[at(110)]
  assert.ok(Math.abs(inputHz[at(110)] - 110) < 0.3)
  assert.ok(Math.abs(outputHz[at(220)] - 220) < 0.3)
  assert.ok(input[at(110)] > 0.1)
  assert.ok(octave(input) < 0.01)
  assert.ok(octave(output) > 0.1)

  send({ type: 'focus', first: edge.id, last: low.id })
  const series = play()
  assert.equal(series.first, edge.id)
  assert.equal(series.last, low.id)
  assert.ok(series.input[at(110)] > 0.1)
  assert.ok(octave(series.input) < 0.01)
  assert.ok(series.output[at(110)] < 0.4 * output[at(110)])
  assert.ok(series.output[at(110)] > 0.001)
  send({ type: 'focus' })
  assert.equal(play(), undefined)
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
  const send = workletPort(port, (m) => heard.push(m))
  const patch = build('Meter', 'Drum')
  const pad = addPad(patch, 'Skin', 48)
  const part = addPart(patch, 'osc', 'Body', pad.id, {}, { s: 90 })
  const fx = insert(patch, part, 'drive')
  const out = [[new Float32Array(128), new Float32Array(128)]]
  const render = () => node.process([], out)
  const strike = (id) => send({ type: 'on', key: pad.key, id, v: 80 })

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
  // a second read sees the same controls with all meters drained.
  const last = heard.at(-1)
  assert.ok(last.peak > 0)
  assert.ok(last.excursion[fx.id].low < 0 && last.excursion[fx.id].high > 0)
  const { dryEnergy, wetEnergy } = last.balance[fx.id]
  assert.ok(dryEnergy > 0 && wetEnergy > 0)
  assert.deepEqual(
    { ...last, peak: 0, excursion: {}, balance: {} },
    structuredClone(node.player.info())
  )
})

test('the sample transfer returns its buffer after the last block and reuses just the required range', () => {
  const large = new Float32Array(100000).fill(0.3)
  const small = new Float32Array(21003).fill(0.1)
  media.frames.set('long', { samples: large, rate: 48000 })
  media.frames.set('clip', { samples: small, rate: 48000 })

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
    const send = workletPort(port, (m) => messages.push(m))
    const out = [[new Float32Array(128), new Float32Array(128)]]
    const patch = build('Takes')
    const [source] = addPart(patch, 'take', 'Layer', '', { asset: { id: 'long' } }).sources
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
    media.frames.delete('long')
    media.frames.delete('clip')
  }
})

test('a live sample swap sends just the new recording once to each player', () => {
  const patch = library.get('hold').open().patch
  const take = patch.parts.flatMap((p) => p.sources).find((m) => m.kind === 'take')
  const sample = 'deepTap'
  const messages = []
  const send = encodeTo((m) => messages.push(m))
  send({ type: 'program', patch })
  const original = messages[0].items.length
  assert.equal(original, media.active(patch).length)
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
  assert.equal(frames, media.frames.get(sample))
  for (const index of [3, 5]) {
    assert.deepEqual(JSON.parse(decode(messages[index].changes[0].drawing)), { id: sample })
  }
})

test('raw keys follow the player’s velocity split while a direct pad chooses its stroke', () => {
  const patch = library.get('kit').open().patch
  const pad = patch.pads[0]
  pad.note = 60
  pad.altMax = 62
  const hits = []
  const player = engine(48000, (message) => hits.push(message))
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
  const send = midiPort('keys', {
    press: (...values) => log.push(['on', ...values]),
    release: (id, cut) => log.push([cut ? 'cut' : 'off', id]),
    keySustain: (id) => log.push(['pedal', id]),
    bend: (value) => log.push(['bend', value]),
    wheel: (value) => log.push(['wheel', value]),
    pressure: (value) => log.push(['pressure', value]),
    keyPressure: (id, value) => log.push(['finger', id, value])
  })
  send(0x90, 60, 94)
  send(0xb0, 64, 127)
  send(0x80, 60, 0)
  send(0xa0, 60, 113)
  send(0x90, 60, 115)
  send(0xa0, 60, 57)
  send(0xa0, 60, 0)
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
    ['pedal', 'midikeys/1'],
    ['on', 'midikeys/2', 60, 115, 1],
    ['finger', 'midikeys/2', 57 / 127],
    ['finger', 'midikeys/2', 0],
    ['on', 'midikeys/3', 64, 65, 2],
    ['off', 'midikeys/3'],
    ['off', 'midikeys/1'],
    ['cut', 'midikeys/2'],
    ['on', 'midikeys/4', 63, 84, 1],
    ['pedal', 'midikeys/4'],
    ['off', 'midikeys/4']
  ])
})

function sleepingHost() {
  const contexts = [],
    packets = []
  const surface = {
    navigator: { audioSession: { type: 'auto' } },
    requestIdleCallback(action) {
      this.idle = action
    },
    addEventListener(event, action) {
      this[event] = action
    },
    AudioContext: class {
      sampleRate = 48000
      state = 'running'
      load = Promise.withResolvers()
      audioWorklet = { addModule: () => this.load.promise }
      constructor() {
        contexts.push(this)
      }
      createAnalyser() {
        return { connect() {}, disconnect() {} }
      }
      async suspend() {
        this.state = 'suspended'
      }
      async resume() {
        this.state = 'running'
      }
      async close() {
        this.state = 'closed'
      }
    },
    AudioWorkletNode: class {
      constructor(context) {
        context.node = this
      }
      port = {
        postMessage(packet) {
          packets.push(packet)
        },
        close() {
          this.closed = true
        }
      }
      connect() {}
      disconnect() {}
    }
  }
  const audio = host({ update() {}, error: assert.fail }, '', surface)
  return { audio, surface, contexts, packets }
}

test('an idle worklet stays silent until the first key chooses the current patch', async () => {
  const { audio, surface, contexts, packets } = sleepingHost()
  audio.program(library.get('init').open().patch)
  const idle = surface.idle()
  const [context] = contexts
  context.load.resolve()
  await idle
  const patch = library.get('metro').open().patch
  audio.program(patch, '', { restart: true })
  audio.loop(false)
  surface.pointerup()
  assert.ok(context.node)
  assert.equal(context.state, 'suspended')
  assert.equal(surface.navigator.audioSession.type, 'auto')
  assert.deepEqual(packets, [])

  await audio.hit({ id: 'beat', key: 36, v: 105 })
  assert.equal(contexts.length, 1)
  assert.equal(audio.running, true)
  const expected = []
  encodeTo((packet) => expected.push(packet))({ type: 'program', patch })
  assert.deepEqual(packets[0].data, expected[0].data)
  assert.equal(packets.at(-1).id, 'beat')
})

test('a failed idle load leaves the first touch free to open audio', async () => {
  const { audio, surface, contexts, packets } = sleepingHost()
  audio.program(library.get('init').open().patch)
  const idle = surface.idle()
  contexts[0].load.reject(Error('Needs a gesture'))
  await idle
  assert.equal(contexts[0].state, 'closed')
  const first = audio.hit({ id: 'tap', key: 60, v: 94 })
  contexts[1].load.resolve()
  await first
  assert.equal(packets.at(-1).id, 'tap')
})

test('a quick touch during worklet preparation keeps its original duration', async () => {
  const { audio, surface, contexts, packets } = sleepingHost()
  const patch = library.get('init').open().patch
  audio.program(patch)
  const idle = surface.idle()
  const held = audio.hit({ id: 'tap', key: 60, v: 100 })
  audio.off('tap')
  assert.equal(contexts.length, 1)
  contexts[0].load.resolve()
  await Promise.all([idle, held])
  const start = packets.find((m) => m.type === 'on')
  const end = packets.find((m) => m.type === 'off')
  assert.ok(end.startupFrame >= start.startupFrame)

  // A five-block touch that finished entirely before the first render.
  end.startupFrame = start.startupFrame + 5 * 128
  const player = processor(() => {})
  for (const data of packets) player.port.onmessage({ data })
  const live = engine(48000)
  live.message({ type: 'program', patch })
  live.message({ type: 'on', id: 'tap', key: 60, v: 100 })
  const block = () => [new Float32Array(128), new Float32Array(128)]
  const output = block(),
    expected = block()
  for (let i = 0; i < 20; ++i) {
    if (i === 5) live.message({ type: 'off', id: 'tap' })
    live.render(...expected)
    player.process([], [output])
    if (!i) assert.ok(output[0].some((v) => v !== 0))
    assert.deepEqual(output, expected)
  }
})

test('a restored page keeps the patch and cannot inherit a late worklet or note', async () => {
  const { audio, surface, contexts, packets } = sleepingHost()
  audio.program(library.get('init').open().patch)
  surface.pointerup()
  assert.equal(contexts.length, 0)
  assert.equal(surface.navigator.audioSession.type, 'auto')
  const before = audio.hit({ id: 'before', key: 62, v: 82 })
  assert.equal(surface.navigator.audioSession.type, 'playback')
  surface.pagehide()
  delete surface.navigator.audioSession
  const after = audio.hit({ id: 'after', key: 69, v: 108 })
  contexts[1].load.resolve()
  await after
  contexts[0].load.resolve()
  await before

  assert.equal(contexts[0].state, 'closed')
  assert.equal(contexts[0].node, undefined)
  assert.equal(audio.running, true)
  contexts[1].state = 'interrupted'
  surface.pointerup()
  assert.equal(audio.running, true)
  assert.equal(packets.filter((p) => p.type === 'program').length, 1)
  assert.deepEqual(
    packets.filter((p) => p.type === 'on').map((p) => p.id),
    ['after']
  )
  surface.pagehide()
  assert.equal(audio.running, false)
  assert.equal(contexts[1].node.port.closed, true)
  assert.equal(contexts[1].node.port.onmessage, null)
})

test('a fresh patch cancels a waking key but keeps the pattern and later keys', async () => {
  const messages = []
  const { promise, resolve } = Promise.withResolvers()
  const audio = playback(
    { wake: () => promise, started: true },
    { update() {}, error: assert.fail }
  )
  audio.program(library.get('init').open().patch)
  const before = audio.hit({ id: 'old', key: 42, v: 102 })
  const loop = audio.loop(true)

  const patch = library.get('relay').open().patch
  audio.program(patch, '', { restart: true })
  const after = audio.hit({ id: 'new', key: 57, v: 98 })
  audio.program({ ...patch, name: 'Revised' })
  audio.attach((packet) => messages.push(packet))
  resolve()
  await Promise.all([before, loop, after])

  assert.equal(messages[0].patch.name, 'Revised')
  assert.deepEqual(
    messages.filter((m) => m.type === 'loop'),
    [{ type: 'loop', play: true }]
  )
  assert.deepEqual(
    messages.filter((m) => m.type === 'on').map((m) => m.id),
    ['new']
  )
})

test('ending an audition while the web player is waking cancels its unsent strike', async () => {
  const messages = []
  const { promise, resolve } = Promise.withResolvers()
  const audio = playback(
    { wake: () => promise, started: true },
    { update() {}, error: assert.fail }
  )
  const original = library.get('init').open().patch
  const candidate = library.get('relay').open().patch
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
  const audio = playback({ started: true }, { update() {}, error: assert.fail })
  audio.attach((m) => messages.push(m))
  const a = library.get('relay').open().patch
  const b = library.get('linden').open().patch
  const patch = patternFit(a, b).build().patch
  audio.program(a)
  audio.audition(patch, { whole: true })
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
  const audio = playback({ started: true }, { update() {}, error: assert.fail })
  audio.attach(encodeTo((m) => packets.push(m)))
  const { patch } = library.get('crowded').open()
  const s = new Session(patch, (type, change) => {
    if (type === 'structure') audio.program(s.p, '', change)
  })
  audio.program(s.p)
  packets.length = 0
  let hit
  audio.value(s.p.main, 'level', -12)
  s.arrange('New step', (p) => (hit = addEvent(p, 1, { key: 105 })))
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
