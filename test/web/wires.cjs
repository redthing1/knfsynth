'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { replace } = require('../../src/editor/model/exchange.js')
const { engine, library, math, renderNote } = require('./setup.cjs')
const { audioLinks, fields, grainRead, hitLaunch } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { contact } = require('../../src/editor/model/contact.js')
const { directStrike, projectStrike } = require('../../src/editor/model/contact_edit.js')
const {
  addMod,
  addPad,
  addPart,
  addSource,
  publish,
  remove,
  route
} = require('../../src/editor/model/compose.js')
const {
  extensionChoice,
  feedChoice,
  listenConnection
} = require('../../src/editor/model/choices.js')
const {
  addWire,
  canFeed,
  oscillatorInputs,
  quickWire
} = require('../../src/editor/model/oscillators.js')
const { copy, incoming } = require('../../src/editor/model/patch.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { available } = require('../../src/editor/model/assignment.js')
const { Session } = require('../../src/editor/model/session.js')
const { rate, size, spectrum } = require('./support/overlap.cjs')

test('hearing the driver, its direct level and its effect leaves the played patch intact', () => {
  const s = new Session(library.get('luma').open().patch)
  const [wire] = s.group[0].wires
  const hammer = s.byId.get(wire.from)
  const trial = (key) => listenConnection(s, hammer, wire, key)
  const hear = (p) => renderNote(p, { keys: [60], frames: 4096 })
  const original = copy(s.p)

  assert.equal(trial('source').monitor, hammer.id)
  assert.equal(trial('all').monitor, '')
  const mix = hear(s.p)
  assert.deepEqual(hear(trial('all').patch), mix)
  assert.deepEqual(hear(trial('direct').patch), mix)
  assert.notDeepEqual(hear(trial('link').patch), mix)
  assert.deepEqual(s.p, original)

  hammer.level = 25
  const muted = trial('direct').patch
  assert.ok(incoming(muted, hammer.id, 'level').every((l) => !l.on))
  assert.deepEqual(hear(muted), mix)
  assert.notDeepEqual(hear(s.p), mix)
})

test('removing sync for one listen preserves the direct sound and a second receiver', () => {
  const p = build('Pair')
  const part = addPart(p)
  const [source] = part.sources
  const a = addSource(p, part, 'osc', { ratio: 1.5 })
  const b = addSource(p, part, 'osc', { ratio: 2 })
  const sync = addWire(p, part, source, a, { link: 2, depth: 100 })
  addWire(p, part, source, b, { depth: 15 })
  const s = new Session(p)
  const expected = copy(p)
  expected.parts[0].wires[0].on = 0
  const trial = listenConnection(s, source, sync, 'link')
  assert.deepEqual(trial.patch, expected)
  assert.equal(sync.on, 1)
})

test('a stroke override cannot restore a muted connection during a comparison', () => {
  const s = new Session(library.get('squeeze').open().patch)
  const part = s.group[0]
  const [wire] = part.wires
  const source = s.byId.get(wire.from)
  const scope = part.pad + 'B'
  const direct = source.id + '.level'
  const link = wire.id + '.on'
  Object.assign(s.p.local[scope], { [direct]: 30, [link]: 1 })
  const trial = (key) => listenConnection(s, source, wire, key).patch.local[scope]
  assert.equal(trial('direct')[direct], undefined)
  assert.equal(trial('direct')[link], 1)
  assert.equal(trial('link')[link], undefined)
  assert.equal(trial('link')[direct], 30)
  assert.equal(s.val(source, 'level', scope), 30)
})

test('removing filter FM leaves the filter active and holds its modulated amount at zero', () => {
  const s = new Session(library.get('spar').open().patch)
  const filter = [...s.byId.values()].find((m) => m.driver)
  const source = s.byId.get(filter.driver)
  const { patch } = listenConnection(s, source, filter, 'link')
  const inputs = incoming(patch, filter.id, 'fm')
  assert.ok(inputs.length && inputs.every((m) => !m.on))
  assert.equal(new Session(patch).byId.get(filter.id).on, 1)
  assert.ok(incoming(s.p, filter.id, 'fm').some((m) => m.on))
})

test('one oscillator drives two pitches and only the left input responds to pressure', () => {
  const p = build('Split')
  const part = addPart(p, 'osc', 'Pair', '', { level: 0, shape: 0 })
  const [driver] = part.sources
  const left = addSource(p, part, 'osc', { ratio: 2, pan: -100 })
  const right = addSource(p, part, 'osc', { ratio: 1.5, pan: 100 })
  const a = addWire(p, part, driver, left, { depth: 12 })
  const b = addWire(p, part, driver, right, { link: 2, depth: 100 })
  route(p, 'pressure', a, 'depth', 60)
  route(p, 'wheel', b, 'depth', -30)
  assert.equal(canFeed(part, left, driver), false)
  assert.throws(() => addWire(p, part, driver, right))
  assert.equal(quickWire(part, driver), null)
  assert.equal(quickWire(part, right), b)
  const render = (pressure) => {
    const live = engine(48000)
    live.message({ type: 'program', patch: validate(p), restart: true })
    live.message({ type: 'on', id: 'touch', key: 55, v: 99 })
    live.message({ type: 'keyPressure', id: 'touch', value: pressure })
    const l = new Float32Array(4096),
      r = l.slice()
    live.render(l, r)
    return { l, r, controls: live.info().controls }
  }
  const dry = render(0)
  const pressed = render(1)
  const changed = (x, y) => x.some((v, i) => Math.abs(v - y[i]) > 0.02)
  assert.ok(changed(pressed.l, dry.l))
  assert.deepEqual(pressed.r, dry.r)
  const depth = fields.wire.indexOf('depth')
  assert.equal(pressed.controls[a.id][depth], 72)
  assert.equal(pressed.controls[b.id][depth], 100)
  b.on = 0
  const bypass = render(1)
  assert.ok(changed(pressed.r, bypass.r))
  assert.deepEqual(pressed.l, bypass.l)
  assert.equal(canFeed(part, right, driver), false)
})

test('a silent contact moves just the attack in the player and the scope', () => {
  const p = build('Pick')
  const part = addPart(p, 'osc', 'Bell', '', { shape: 0 }, { a: 0.1 })
  const [tone] = part.sources
  const pick = addSource(p, part, 'contact', { level: 0 })
  const wire = addWire(p, part, pick, tone, { depth: 38 })
  const trace = () =>
    math.waveform({ tone, rate: 48000, inputs: [pick, wire], key: 60, periods: 4 }).samples.slice()
  const hear = () => renderNote(p, { keys: [60], frames: 5760 })
  wire.on = 0
  const dry = hear()
  const plain = trace()
  wire.on = 1
  const hit = hear()
  assert.notDeepEqual(trace(), plain)
  assert.notDeepEqual(hit.slice(0, 480), dry.slice(0, 480))
  assert.deepEqual(hit.slice(480), dry.slice(480))

  pick.contacts[0].at = 50
  const late = hear()
  assert.deepEqual(trace(), plain)
  assert.deepEqual(late.slice(0, 2400), dry.slice(0, 2400))
  assert.notDeepEqual(late.slice(2400), dry.slice(2400))
  assert.deepEqual(late.slice(2880), dry.slice(2880))
})

test('editing the driver drawing in place updates both the scope and the played oscillator', () => {
  for (const kind of ['field', 'bank']) {
    const p = build('Colour')
    const part = addPart(p)
    const [tone] = part.sources
    const source = addSource(p, part, kind, { level: 0 })
    const wire = addWire(p, part, source, tone, { link: 1, depth: 36 })
    const sound = () => [
      math.waveform({ tone, rate: 48000, inputs: [source, wire], key: 60 }).samples.slice(),
      renderNote(p, { keys: [60], frames: 2048 })
    ]
    wire.on = 0
    const dry = sound()
    wire.on = 1
    sound().forEach((samples, i) => assert.notDeepEqual(samples, dry[i]))
    for (const row of source.partials?.points ?? source.points) (row.levels ?? row.bands).fill(0)
    assert.deepEqual(sound(), dry)
  }
})

test('a silent hit launches a Sample into PM on the same frame in the scope and the player', () => {
  const p = build('Impression')
  const part = addPart(p, 'osc', 'Tine', '', { shape: 0 }, { a: 0.1 })
  const [tone] = part.sources
  const clip = Float32Array.from({ length: 3600 }, (_, i) => Math.cos(i * 0.135) * 0.75)
  const take = addSource(p, part, 'take', {
    level: 0,
    asset: { id: media.fromSamples(clip, 48000, 'Film') },
    clock: grainRead,
    gate: hitLaunch,
    size: 9,
    spray: 0,
    spread: 0
  })
  const pick = addSource(p, part, 'contact', { level: 0 })
  take.triggerFrom = pick.id
  const wire = addWire(p, part, take, tone, { depth: 53 })
  const { inputs } = oscillatorInputs(part, tone)
  assert.deepEqual(inputs, [take, pick, wire])
  const sources = [{ ...take, recording: media.frames.get(take.asset.id) }, pick, wire]
  const sound = () => [
    math.waveform({ tone, rate: 48000, inputs: sources, key: 60, periods: 10 }).samples.slice(),
    renderNote(p, { keys: [60], frames: 4096 })
  ]
  wire.on = 0
  const dry = sound()
  wire.on = 1
  const onset = () => sound().map((samples, i) => samples.findIndex((v, j) => v !== dry[i][j]))
  const first = onset()
  assert.ok(first[0] >= 0 && first[0] === first[1])
  pick.contacts[0].at = 15
  assert.deepEqual(
    onset(),
    first.map((i) => i + 720)
  )
  pick.on = 0
  assert.deepEqual(sound(), dry)
  pick.on = 1
  const held = sound()[1]
  const note = () => renderNote(p, { keys: [60], frames: 4096 })
  replace(p, take, 'osc')
  assert.deepEqual(media.active(p), [])
  assert.deepEqual(note(), dry[1])
  assert.deepEqual(media.open(media.pack(p)).patch, p)
  replace(p, take, 'take')
  assert.deepEqual(note(), held)
})

test('Two alternating PM inputs keep their turns in a single strike or a group', () => {
  const p = build('Two hands')
  const part = addPart(p, 'osc', 'Tine')
  const [tone] = part.sources
  const taps = [7, 0, 3, 5].map((at) => contact.make([], at))
  taps[2].level = 0
  const hand = addSource(p, part, 'contact', { contacts: taps })
  const clip = Float32Array.from({ length: 3600 }, (_, i) => Math.cos(i * 0.135) * 0.75)
  const id = media.fromSamples(clip, 48000, 'Reed')
  for (const first of [1, 2]) {
    const take = addSource(p, part, 'take', {
      asset: { id },
      triggerFrom: hand.id,
      clock: grainRead,
      gate: hitLaunch,
      size: 9,
      spray: 0,
      spread: 0,
      first,
      every: 2
    })
    addWire(p, part, take, tone, { depth: first * 31 })
  }
  const [a, b] = part.wires
  const scope = (selection, skip) => {
    const inputs = oscillatorInputs(part, tone).inputs.map((m) => {
      if (m === hand) return { ...hand, ...contact.atStrike(taps, selection, 48) }
      if (m.kind === 'take') return { ...m, recording: media.frames.get(id) }
      return m === skip ? { ...m, on: 0 } : m
    })
    return math.waveform({ tone, inputs, key: 60, rate: 48000, periods: 10 }).samples.slice()
  }
  assert.deepEqual(scope([3]), scope([3], a))
  assert.notDeepEqual(scope([3]), scope([3], b))
  assert.deepEqual(scope([0, 1]), scope([0, 1], b))
  assert.notDeepEqual(scope([0, 1]), scope([0, 1], a))
})

test('a Rake tap shows the selected PM driver without firing its return player', () => {
  const p = build('Ridges')
  const part = addPart(p, 'osc', 'Bell')
  const [tone] = part.sources
  const contacts = [0, 63].map((at, i) => ({ ...contact.make([], at), level: i ? 35 : 94 }))
  const hand = addSource(p, part, 'contact', { clock: 1, contacts, seek: 43 })
  const clip = Float32Array.from({ length: 2400 }, (_, i) => 0.82 * Math.sin(0.27 * i))
  const id = media.fromSamples(clip, 48000, 'Rub')
  for (const direction of [1, 2]) {
    const driver = addSource(p, part, 'take', {
      triggerFrom: hand.id,
      clock: grainRead,
      gate: hitLaunch,
      asset: { id },
      direction,
      first: 3,
      every: 4,
      size: 15,
      skew: 2,
      spray: 0,
      spread: 0
    })
    addWire(p, part, driver, tone, { depth: 16 * direction })
  }
  const original = copy(p)
  const [a, b] = part.wires
  function wave(source, row, skip) {
    const inputs = oscillatorInputs(part, tone).inputs.map((m) => ({
      ...m,
      ...(m.kind === 'take' ? { recording: media.frames.get(id) } : {}),
      on: m === skip ? 0 : m.on
    }))
    const find = (id) => inputs.find((m) => m.id === id)
    projectStrike(inputs, find(hand.id), find(source.from), directStrike(contacts, [row], true))
    return math.waveform({ tone, inputs, key: 60, rate: 48000, periods: 4 }).samples.slice()
  }
  assert.deepEqual(wave(a, 0), wave(a, 0, b))
  assert.notDeepEqual(wave(a, 0), wave(a, 0, a))
  assert.deepEqual(wave(b, 0), wave(b, 0, a))
  assert.notDeepEqual(wave(b, 0), wave(b, 0, b))
  assert.notDeepEqual(wave(a, 0), wave(a, 1))
  assert.deepEqual(p, original)
})

test('exchanging an oscillator parks its outlet until an explicit connection', () => {
  const p = build('Exchange')
  const part = addPart(p)
  const [tone] = part.sources
  const source = addSource(p, part, 'osc', { level: 0 })
  const wire = addWire(p, part, source, tone, { depth: 35 })
  publish(p, wire, 1, 'depth')
  replace(p, source, 'noise')

  const s = new Session(media.open(media.pack(p)).patch)
  const [receiver, noise] = s.group[0].sources
  const current = s.byId.get(wire.id)
  assert.equal(quickWire(s.group[0], noise), undefined)
  const saved = copy(s.p)
  const hear = (patch) => renderNote(patch, { keys: [60], frames: 2048 })
  const dry = hear(s.p)
  feedChoice(s, noise, receiver, { move: current }).commit()
  const live = media.open(media.pack(s.p)).patch
  assert.notDeepEqual(hear(live), dry)
  assert.deepEqual(live.parts[0].wires, [{ ...wire, outlet: 'audio' }])
  assert.deepEqual(live.automation, [wire.id + '.depth'])
  const [t, driver] = live.parts[0].sources
  replace(live, driver, 'osc')
  assert.deepEqual(hear(live), dry)
  replace(live, driver, 'noise')
  assert.ok(quickWire(live.parts[0], driver))
  assert.equal(canFeed(live.parts[0], driver, t, 2), false)
  s.undo()
  assert.deepEqual(s.p, saved)
})

test('a shared input must supply the mode on both strokes', () => {
  const p = build('Pair', 'Drum')
  const pad = addPad(p, 'Bell', 49)
  const part = addPart(p, 'osc', 'Body', pad.id)
  const clock = addSource(p, part, 'osc')
  addSource(p, part, 'bow')
  const wire = addWire(p, part, clock, part.sources[0])
  const s = new Session(p)
  s.select(pad.id, 'B')
  const link = s.byId.get(wire.id)
  s.update(link, 'link', 2)
  s.select(pad.id, 'A')
  const [tone, , bow] = s.group[0].sources
  assert.throws(() => feedChoice(s, bow, tone, { move: link }), /both strokes/)
  assert.throws(() => addWire(p, part, part.sources[2], clock, { link: 4 }))
})

test('move either end while keeping an assignment and its host slot', () => {
  const p = build('Retarget')
  const part = addPart(p)
  const [first] = part.sources
  const second = addSource(p, part, 'table')
  const third = addSource(p, part, 'pulse')
  const wire = addWire(p, part, first, second, { depth: 37, link: 4 })
  const sweep = route(p, 'wheel', wire, 'depth', -16)
  publish(p, wire, 1, 'depth')
  const s = new Session(p)
  const [a, b, c] = s.group[0].sources
  const connection = s.byId.get(wire.id)
  const swap = feedChoice(s, c, b, { move: connection })
  const preview = swap.hear().patch
  assert.equal(connection.from, a.id)
  swap.commit()
  assert.deepEqual(s.p, preview)
  const moved = extensionChoice(s, s.group[0], c, 'osc', {
    input: false,
    mode: 4,
    move: connection
  }).commit()
  const saved = media.open(media.pack(s.p)).patch
  assert.deepEqual(saved.parts[0].wires, [{ ...wire, from: c.id, to: moved.id }])
  assert.deepEqual(saved.automation, [wire.id + '.depth'])
  assert.deepEqual(incoming(saved, wire.id, 'depth'), [sweep])
  remove(saved, saved.parts[0].sources.at(-1))
  assert.equal(saved.automation, undefined)
  assert.equal(saved.links.length, 0)
  validate(saved)
})

test('a disconnected input recovers its amount unless a new one was auditioned', () => {
  const p = build('Parked')
  const part = addPart(p)
  const from = addSource(p, part, 'osc', { level: 0 })
  const link = addWire(p, part, from, part.sources[0], { depth: 43 })
  const wheel = route(p, 'wheel', link, 'depth', -12)
  const s = new Session(p)
  const [to, source] = s.group[0].sources
  feedChoice(s, source, null).commit()
  const before = copy(s.p)
  assert.equal(feedChoice(s, source, to).hear().patch.parts[0].wires[0].depth, 43)
  const connect = feedChoice(s, source, to, { mode: 1, depth: 10.5 })
  const preview = connect.hear().patch
  assert.deepEqual(s.p, before)
  const wire = connect.commit()
  assert.equal(wire.depth, 10.5)
  assert.equal(wire.id, link.id)
  assert.deepEqual(incoming(s.p, wire.id, 'depth'), [wheel])
  assert.deepEqual(s.p, preview)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('a connection added to one stroke starts silent on the other', () => {
  const p = build('Skin', 'Drum')
  const pad = addPad(p, 'Head', 48)
  const part = addPart(p, 'osc', 'Tone', pad.id)
  addSource(p, part, 'osc', { shape: 0, ratio: 3, level: 0 })
  const s = new Session(p)
  s.select(pad.id, 'B')
  const [tone, driver] = s.group[0].sources
  const hit = (alt) => renderNote(s.p, { frames: 2048, keys: [48], pad: pad.id, alt })
  const before = hit(true)
  const op = feedChoice(s, driver, tone, { mode: 0, depth: 8.75 })
  const preview = op.hear().patch
  const original = copy(s.p)
  const wire = op.commit()
  assert.equal(wire.depth, 8.75)
  assert.deepEqual(s.p, preview)
  assert.equal(wire.on, 0)
  assert.equal(s.val(wire, 'on'), 1)
  assert.deepEqual(hit(false), before)
  assert.notDeepEqual(hit(true), before)
  s.undo()
  assert.deepEqual(s.p, original)
})

test('a new Ring target sounds on contact and falls quiet between taps', () => {
  const p = build('Muted key')
  const contacts = [0, 52].map((at) => ({ ...contact.make([], at), decay: 4 }))
  addPart(p, 'contact', 'Pick', '', { level: 0, contacts }, { a: 0.1 })
  const s = new Session(p)
  const part = s.group[0]
  const [source] = part.sources
  const mode = audioLinks.findIndex((m) => m.id === 'ring')
  const op = extensionChoice(s, part, source, 'osc', { mode })
  const listen = (patch) => renderNote(patch, { keys: [60], frames: 4800 })
  const preview = listen(op.hear().patch)
  const tone = op.commit()
  assert.equal(tone.shape, 0)
  assert.equal(tone.width, 0)
  assert.equal(part.wires[0].depth, 100)
  assert.deepEqual(listen(s.p), preview)
  assert.ok(preview.slice(0, 500).some(Boolean))
  assert.ok(preview.slice(1000, 2300).every((x) => Math.abs(x) < 1e-6))
  assert.ok(preview.slice(2450, 3100).some(Boolean))
  part.wires[0].depth = 50
  assert.ok(
    listen(s.p)
      .slice(1000, 2300)
      .some((x) => Math.abs(x) > 0.001)
  )
})

test('a sync clock opens two turns at its tuned rate and leaves the receiver alone', () => {
  const p = build('Clock')
  addPart(p, 'osc', 'Reed', '', { ratio: 2.38, shape: 0, width: 0 })
  const s = new Session(p)
  const part = s.group[0]
  const [tone] = part.sources
  const sync = audioLinks.findIndex((mode) => mode.clock)
  const clock = extensionChoice(s, part, tone, 'osc', { input: true, mode: sync }).commit()
  const [wire] = part.wires
  assert.equal(clock.level, 0)
  assert.equal(tone.ratio, 2.38)
  assert.equal(wire.depth, 100)
  assert.equal(wire.window, 50)

  const input = [clock, wire]
  const view = () =>
    math.waveform({ tone, rate: 48000, inputs: input, key: 69, periods: 2, clock: clock.id })
  const first = view()
  assert.equal(first.clockHz, 220)
  assert.ok(Math.abs(first.span - (2 * 48000) / 220) < 1e-6)
  const index = first.crossings.findIndex(Boolean)
  assert.ok(Math.abs(index + first.crossings[index] - first.span / 2) < 1e-5)
  assert.ok(Math.abs(first.window[0] - 1 / 3) < 1e-6)
  const original = first.samples.slice()
  wire.window = 100
  const soft = view()
  assert.equal(soft.window[0], 0)
  assert.notDeepEqual(soft.samples, original)
  assert.ok(Math.abs(soft.window[Math.round(soft.span / 4)] - 1) < 0.001)
  const spectrum = math.sourceSpectrum({
    tone,
    rate: 48000,
    inputs: input,
    key: 69,
    clock: clock.id
  })
  assert.equal(spectrum.hz, 220)
  assert.equal(spectrum.pitch, first.hz)

  // a clock can follow a third source and be driven in turn. the guide
  // follows actual crossings, including fractional movement under fm.
  const reference = addSource(s.p, part, 'osc', { ratio: 1.5, level: 0, shape: 0 })
  clock.follows = reference.id
  input.push(reference)
  assert.equal(view().clockHz, 330)
  const before = view().crossings.slice()
  const fm = addWire(s.p, part, reference, clock, { link: 1, depth: 5 })
  input.push(fm)
  assert.notDeepEqual(view().crossings, before)
  assert.equal(tone.ratio, 2.38)
})

test('A soft sync target starts close enough to lock and can slip without retuning its clock', () => {
  const p = build('Clock')
  addPart(p, 'osc', 'Tone', '', { shape: 0, width: 0 })
  const s = new Session(p)
  const part = s.group[0]
  const [clock] = part.sources
  const link = audioLinks.findIndex((mode) => mode.id === 'pull')
  const tone = extensionChoice(s, part, clock, 'osc', { input: false, mode: link }).commit()
  const [wire] = part.wires
  const view = () =>
    math.waveform({
      tone,
      rate: 48000,
      inputs: [clock, wire],
      key: 69,
      periods: 2,
      clock: clock.id
    })
  const start = view()
  const interval = start.hz / start.clockHz
  assert.ok(interval > 2 && interval < 2 + audioLinks[link].range)
  assert.equal(wire.link, link)
  assert.equal(wire.depth, 100)

  const held = start.samples.slice()
  wire.depth = 0
  const free = view()
  assert.equal(free.clockHz, start.clockHz)
  assert.notDeepEqual(free.samples, held)
  wire.depth = 100
  assert.deepEqual(view().samples, held)
})

test('one sync link can count three turns without retuning the driver or its other target', () => {
  const p = build('Clock')
  const part = addPart(p, 'osc', 'Tone', '', { shape: 1, ratio: 1.64 })
  const [tone] = part.sources
  const clock = addSource(p, part, 'osc', { shape: 0, width: 0, level: 0, ratio: 1.5 })
  const wire = addWire(p, part, clock, tone, { link: 2, depth: 100, window: 100, every: 3 })
  const second = addSource(p, part, 'osc', { shape: 2, ratio: 2.4, level: 0 })
  const direct = addWire(p, part, clock, second, { link: 2, depth: 100 })
  const view = (target, input) =>
    math.waveform({
      tone: target,
      rate: 48000,
      inputs: [clock, input],
      key: 69,
      periods: 2,
      clock: clock.id
    })

  assert.equal(view(second, direct).clockHz, 660)
  const wave = view(tone, wire)
  assert.equal(wave.clockHz, 220)
  const edges = Array.from(wave.crossings.entries()).filter(([, x]) => x !== 0)
  for (const [i, [index, edge]] of edges.slice(0, 5).entries()) {
    assert.equal(edge > 0, i === 2)
    assert.ok(Math.abs(index + Math.abs(edge) - ((i + 1) * 48000) / 660) < 1e-5)
  }
  assert.ok(edges.length >= 5)
  assert.ok(wave.window[Math.round(wave.span / 4)] > 0.999)
  assert.equal(
    math.sourceSpectrum({ tone, rate: 48000, inputs: [clock, wire], key: 69, clock: clock.id }).hz,
    220
  )

  const hear = () => renderNote(p, { keys: [69], frames: 4096 })
  const divided = hear()
  wire.every = 1
  assert.notDeepEqual(hear(), divided)
  clock.ratio = 0.5
  const low = hear()
  for (let i = 0; i < low.length; ++i) assert.ok(Math.abs(low[i] - divided[i]) < 1e-5)

  wire.every = 3
  publish(p, wire, 1, 'every')
  const s = new Session(media.open(media.pack(p)).patch)
  const link = s.byId.get(wire.id)
  assert.equal(link.every, 3)
  assert.ok(available(s, link, 'every'))
  link.link = 1
  assert.ok(!available(s, link, 'every'))
})

test('a window can be modulated and assigned, and sleeps on other input types', () => {
  const p = build('Window')
  const part = addPart(p, 'osc', 'Tone', '', { shape: 1, ratio: 1.64 })
  const [tone] = part.sources
  const clock = addSource(p, part, 'osc', { shape: 0, width: 0, level: 0 })
  const wire = addWire(p, part, clock, tone, { link: 2, depth: 100, window: 74 })
  const amount = route(p, 'pressure', wire, 'window', -55)
  publish(p, wire, 1, 'window')
  const saved = media.open(media.pack(p)).patch
  assert.deepEqual(saved.automation, [wire.id + '.window'])
  assert.deepEqual(incoming(saved, wire.id, 'window'), [amount])
  const s = new Session(saved)
  const connection = s.byId.get(wire.id)
  assert.ok(available(s, connection, 'window'))
  const hear = () => renderNote(s.p, { frames: 4096, keys: [57] })
  const soft = hear()
  connection.window = 0
  assert.notDeepEqual(soft, hear())
  connection.link = 1
  assert.ok(!available(s, connection, 'window'))
  const fm = hear()
  connection.window = 74
  assert.deepEqual(fm, hear())
  connection.link = 2
  assert.deepEqual(soft, hear())
})

test('ring depth follows the LFO without copying its sidebands at the control rate', () => {
  const p = build('Motion')
  const part = addPart(p, 'osc', 'Tone', '', { shape: 0, ratio: 2 }, { a: 0.1, d: 0.1, s: 100 })
  const driver = addSource(p, part, 'osc', { shape: 0, level: 0 })
  const link = addWire(p, part, driver, part.sources[0], { link: 3, depth: 50 })
  const lfo = addMod(p, 'lfo', 'Depth', { rate: 14, clock: 1 })
  route(p, lfo, link, 'depth', 49)

  const audio = renderNote(p, { rate, frames: 48000, keys: [69] })
  const bins = spectrum(audio, 1700)
  const at = (hz) => bins[Math.round((hz * size) / rate)]
  const carrier = 880
  const side = at(carrier + 14)
  const image = at(carrier + rate / 64 - 14)
  assert.ok(side > -40)
  assert.ok(image < side - 75)
})
