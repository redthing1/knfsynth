'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play, difference } = require('./support/stereo.cjs')
const { engine, renderNote, math } = require('./setup.cjs')
const { Session } = require('../../src/editor/model/session.js')
const { available, reach } = require('../../src/editor/model/assignment.js')
const { strip } = require('../../src/editor/model/strip.js')
const { chain } = require('../../src/editor/model/chain.js')
const { build } = require('../../src/editor/model/create.js')
const {
  insert,
  addPad,
  addSource,
  addPart,
  route,
  addMod,
  replace,
  clean
} = require('../../src/editor/model/compose.js')
const { changes } = require('../../src/editor/model/changes.js')
const { validate } = require('../../src/editor/model/material.js')
const { copy } = require('../../src/editor/model/patch.js')
const { copyPad, pastePad } = require('../../src/editor/model/transfer.js')
const { limits } = require('../../src/knf/patch/catalog.js')

function strike(drum = false) {
  const patch = build('Contact', drum ? 'Drum' : 'Voice')
  const pad = drum ? addPad(patch, 'Wood', 43) : null
  const part = addPart(
    patch,
    'noise',
    'Stick',
    pad?.id,
    { seed: 14, level: 74 },
    { a: 0.25, d: 34, s: 0, r: 40 }
  )
  patch.main.level = -16
  return { patch, part, pad }
}

test('a temporary power comparison lifts exactly one assignment on a held key', () => {
  const p = build('Compare')
  const part = addPart(p, 'osc', 'Tone', '', { shape: 0, width: 0 }, { a: 0.1, s: 100 })
  const link = route(p, 'velocity', part.sources[0], 'level', -60)
  const hear = play(p)
  const steady = play(p)
  const { post } = hear(600)
  steady(600)

  post({ type: 'comparePower', id: link.id })
  assert.ok(difference(hear(512).samples, steady(512).samples) > 0.05)
  post({ type: 'comparePower', id: '' })
  hear(192)
  steady(192)
  assert.deepEqual(hear(1024).samples, steady(1024).samples)
})

test('Listening across a split and its join never cuts straight to a silent return', () => {
  const p = build('Split')
  const b = addPart(p, 'osc', 'Tone', '', { shape: 0, width: 0 }, { a: 0.1, s: 100 })
  const stage = insert(p, b, 'parallel', { mix: 100 })
  for (const lane of stage.lanes) lane.level = 0
  const listen = play(p, stage, 'input')
  const { samples, post } = listen(1200)
  const last = samples.at(-1)
  assert.ok(Math.abs(last) > 0.04)
  post({ type: 'listen', id: stage.id })
  const joined = listen(178).samples
  assert.equal(joined[0], last)
  assert.equal(joined[97], 0)

  post({ type: 'listen', id: stage.id, band: 'input' })
  const back = listen(178).samples
  assert.equal(back[0], 0)
  assert.ok(Math.abs(back.at(-1)) > 0.04)
})

test('listening in a gap hears the input even on a silent split or a processor with wet taps', () => {
  const { patch, part } = strike()
  const split = insert(patch, part, 'parallel')
  const [lane] = split.lanes
  lane.level = 0
  const body = insert(patch, lane, 'body')
  const drive = insert(patch, lane, 'drive', { drive: 24 })
  const delay = insert(patch, null, 'echo', { mix: 100, time: 220, sync: 0 })
  const hear = (node, band) => play(patch, node, band)(2048).samples

  const strikeInput = hear(part.amp)
  assert.deepEqual(hear(part.amp, 'input'), strikeInput)
  assert.deepEqual(hear(body, 'input'), strikeInput)
  assert.deepEqual(hear(lane, 'input'), strikeInput)
  assert.notDeepEqual(hear(lane, 'input'), hear(lane))
  assert.notDeepEqual(hear(body, 'input'), hear(body))
  assert.deepEqual(hear(drive, 'input'), hear(body))
  assert.notDeepEqual(hear(drive, 'input'), hear(drive))
  assert.deepEqual(hear(delay, 'input'), hear(part))
  assert.notDeepEqual(hear(delay, 'input'), hear(delay))

  chain.divide(patch, split, 1)
  assert.deepEqual(hear(lane, 'input'), hear(body, 'input'))
  assert.notDeepEqual(hear(lane, 'input'), strikeInput)
})

test('a stereo insert on a single mono layer has independent sides and a wet tap', () => {
  const { patch, part } = strike()
  const fx = insert(patch, part, 'shifter', { shift: 7, spread: 10, mix: 0 })
  assert.deepEqual(math.shifts(fx), [-3, 17])
  const { samples, right } = play(patch)()
  assert.deepEqual(samples, right)
  const wet = play(patch, fx, 'wet')()
  assert.ok(difference(wet.samples, wet.right) > 0.001)
  fx.mix = 100
  const full = play(patch)()
  assert.ok(difference(full.samples, full.right) > 0.001)
  assert.ok(difference(full.samples, samples) > 0.001)
})

test('editing the dry path keeps the same hit through bypass and a filter change', () => {
  const { patch, part } = strike()
  const stage = insert(patch, part, 'parallel')
  const wet = insert(patch, stage.lanes[1], 'edge', { cut: 16500, q: 60 })
  const split = play(patch)
  const direct = copy(patch)
  direct.parts[0].fx = [{ ...wet, mix: 50 }]
  const mixed = play(direct)
  const compare = (frames) => {
    const a = split(frames),
      b = mixed(frames)
    assert.ok(difference(a.samples, b.samples) < 1e-7)
    return [a.post, b.post]
  }
  const [left, right] = compare(241)
  insert(patch, stage.lanes[0], 'filter', { on: 0 })
  left({ type: 'program', patch })
  compare(211)
  for (const kind of ['transistor', 'filter', 'ladder']) {
    replace(patch, wet, kind)
    replace(direct, direct.parts[0].fx[0], kind)
    direct.parts[0].fx[0].mix = 50
    left({ type: 'program', patch })
    right({ type: 'program', patch: direct })
    compare(375)
  }
  for (const on of [0, 1]) {
    const message = { type: 'panel', changes: [{ id: wet.id, key: 'on', value: on }] }
    left(message)
    right(message)
    compare(199)
  }
})

test('Drive Mix follows an independent dry branch through silence and wake', () => {
  const { patch, part } = strike()
  const split = insert(patch, part, 'parallel')
  const drive = insert(patch, split.lanes[1], 'drive', { type: 1, drive: 20, mix: 100 })
  const branched = play(patch)
  part.fx = [{ ...drive, mix: 50 }]
  const mixed = play(patch)
  for (const [frames, mix] of [
    [71, 0],
    [145, 100],
    [83, 0],
    [27, 100],
    [267, 0]
  ]) {
    const left = branched(frames)
    const right = mixed(frames)
    assert.ok(difference(left.samples, right.samples) < 1e-7)
    const change = (value) => ({ type: 'panel', changes: [{ id: drive.id, key: 'mix', value }] })
    left.post(change(mix))
    right.post(change(mix / 2))
  }
})

test('Sweep keeps its attack alongside Edge or Transistor under cutoff FM', () => {
  for (const kind of ['edge', 'transistor']) {
    const { patch, part, pad } = strike(true)
    patch.main.level = -30
    part.amp.wait = 3.7
    const driver = addSource(patch, part, 'osc', { pitch: 31, level: 0, restart: 0 })
    const [a, b] = insert(patch, part, 'parallel').lanes
    const controls = { driver: driver.id, cut: 11700, q: 61, push: 17, fm: 19 }
    insert(patch, a, 'sweep', controls)
    insert(patch, b, kind, controls)
    const hit = () => renderNote(patch, { keys: [43], pad: pad.id, frames: 2903 })
    const both = hit()
    b.on = 0
    const first = hit()
    a.on = 0
    b.on = 1
    const second = hit()
    assert.ok(first.some((x) => Math.abs(x) > 1e-4))
    assert.ok(second.some((x) => Math.abs(x) > 1e-4))
    assert.ok(
      difference(
        both,
        first.map((x, i) => x + second[i])
      ) < 1e-7
    )
  }
})

test('a full chain can still move its own inserts between existing paths', () => {
  const { patch, part } = strike()
  const stage = insert(patch, part, 'parallel')
  const fx = insert(patch, stage.lanes[0], 'filter')
  const end = insert(patch, stage.lanes[1], 'parallel')
  assert.deepEqual(
    chain.path(patch, end.lanes[1]).map(({ lane }) => lane),
    [stage.lanes[1], end.lanes[1]]
  )

  for (let i = chain.freeSlots(patch, part); i > 0; i--) insert(patch, part, 'filter')
  assert.equal(chain.fits(patch, part, fx), false)
  assert.equal(chain.fits(patch, part, fx, { from: part }), true)
  assert.equal(chain.fits(patch, part, fx, { from: part, extra: 1 }), false)

  const bus = insert(patch, null, 'parallel')
  insert(patch, bus.lanes[0], 'room')
  for (let i = chain.freeSlots(patch); i > 0; i--) insert(patch, null, 'filter')
  assert.equal(chain.fits(patch, null, bus, { from: undefined }), true)
  assert.equal(chain.fits(patch, undefined, bus), false)
  assert.equal(chain.fits(patch, null, fx), false)
})

test('tracking sleeps on the bus and returns with its links even inside a moved split', () => {
  const { patch, part } = strike()
  const stage = insert(patch, part, 'parallel')
  const follow = addMod(patch, 'macro', 'Play')
  const effects = ['body', 'filter', 'ladder'].map((kind) => {
    const fx = insert(patch, stage.lanes[0], kind, { key: 53 })
    const link = route(patch, follow, fx, 'key', 35)
    return { fx, link }
  })
  function check(onPart) {
    const s = new Session(patch, () => {})
    for (const { fx, link } of effects) {
      assert.equal(available(s, fx, 'key'), onPart)
      assert.equal(available(s, fx, 'mix'), true)
      assert.equal(!!strip.control(s, fx.id + '.key'), onPart)
      assert.equal(!!reach(s, link), onPart)
      assert.equal(s.byId.get(fx.id).key, 53)
      assert.equal(s.byId.get(link.id).amount, 35)
    }
  }
  check(true)
  chain.move(patch, stage, patch.bus)
  check(false)
  chain.move(patch, stage, part.fx)
  check(true)
})

test('the first pan on a held mono note opens a stereo path without restarting the filter', () => {
  const p = build('Shift')
  const part = addPart(p, 'osc', 'Reed', '', { width: 0 }, { s: 100 })
  const split = insert(p, part, 'parallel')
  const [lead, other] = split.lanes
  lead.level = 100
  other.level = 0
  insert(p, lead, 'filter', { cut: 720, q: 61 })
  const moved = play(p)
  const ref = play(p)
  const { post } = moved(2048)
  ref(2048)
  post({ type: 'panel', changes: [{ id: lead.id, key: 'pan', value: 100, scope: '' }] })
  const signal = moved(4096)
  const centre = ref(4096).samples
  assert.ok(difference(signal.right.slice(0, 3), centre.slice(0, 3)) < 0.01)
  assert.ok(signal.samples.slice(2048).every((x) => x === 0))
  assert.ok(
    difference(
      signal.right.slice(2048),
      centre.slice(2048).map((x) => x * Math.SQRT2)
    ) < 2e-6
  )
})

for (const shared of [false, true]) {
  const where = shared ? 'at the output' : 'on a part'
  test('one strike through three paths ' + where + ', then one common drive', () => {
    const { patch, part } = strike()
    part.amp.pan = 39
    const target = shared ? null : part
    const noise = play(patch)()
    const body = insert(patch, target, 'body', { mode: 2, tune: 212, mix: 100, decay: 516 })
    const direct = copy(patch)
    const ring = play(patch)()
    const stage = chain.split(patch, body)
    const [first, second] = stage.lanes
    const third = chain.addPath(patch, stage)
    const high = insert(patch, second, 'filter', { type: 2, cut: 2500, q: 50 })
    assert.deepEqual(play(patch)().samples, ring.samples)
    assert.deepEqual(play(patch, third)().samples, noise.samples)
    assert.deepEqual(play(patch, stage, 'input')().samples, noise.samples)
    assert.deepEqual(play(patch, first)().samples, ring.samples)
    const edge = play(patch, second)()
    assert.deepEqual(edge.samples, play(patch, high)().samples)
    assert.ok(difference(edge.samples, ring.samples) > 1e-3)
    first.level = 54
    second.level = 35
    third.level = 11
    const sum = play(patch)()
    for (const ch of ['samples', 'right']) {
      const expected = noise[ch].map((x, i) => 0.11 * x + 0.54 * ring[ch][i] + 0.35 * edge[ch][i])
      assert.ok(difference(expected, sum[ch]) < 2e-7)
    }

    const drive = insert(patch, target, 'drive', { drive: 24, mix: 100 })
    const after = play(patch)().samples
    assert.deepEqual(play(patch, stage)().samples, sum.samples)
    chain.move(patch, drive, second.fx)
    assert.ok(difference(after, play(patch)().samples) > 1e-3)
    chain.move(patch, drive, chain.locate(patch, stage).fx)
    assert.deepEqual(play(patch)().samples, after)

    chain.flatten(patch, stage, [first])
    insert(direct, shared ? null : direct.parts[0], 'drive', { drive: 24, mix: 100 })
    assert.deepEqual(play(patch)().samples, play(direct)().samples)
  })

  test('the mixer reads the signal on both sides of the return fader ' + where, () => {
    const { patch, part } = strike()
    part.amp.pan = 56
    const group = insert(patch, shared ? null : part, 'parallel')
    const [a, b] = group.lanes
    a.level = 33
    a.invert = 1
    b.level = 0
    const disabled = chain.addPath(patch, group)
    disabled.on = 0
    const render = play(patch)
    const { info } = render(512)
    const { levels } = info()
    assert.ok(levels[a.id].input > 0.01)
    assert.equal(levels[a.id].input, levels[b.id].input)
    assert.equal(levels[a.id].output, levels[a.id].input * 0.33)
    assert.equal(levels[b.id].output, 0)
    assert.equal(levels[disabled.id], undefined)
    assert.deepEqual(info().levels, {})
  })

  test('path width keeps the centre while the pan moves just one return ' + where, () => {
    const p = build('Image')
    const part = addPart(p, 'osc', 'Tone', '', { width: 0, pan: -100 })
    const split = insert(p, shared ? null : part, 'parallel')
    const [dry, side] = split.lanes
    dry.level = 100
    side.level = 0
    const signal = play(p)(4096)
    assert.ok(signal.right.every((x) => x === 0))
    for (const [width, left, right] of [
      [0, 0.5, 0.5],
      [50, 0.75, 0.25],
      [200, 1.5, -0.5]
    ]) {
      dry.stereo = width
      const moved = play(p)(4096)
      assert.ok(
        difference(
          signal.samples.map((x) => left * x),
          moved.samples
        ) < 1e-7
      )
      assert.ok(
        difference(
          signal.samples.map((x) => right * x),
          moved.right
        ) < 1e-7
      )
    }
    // the branch headphones hear placement even at zero on the return.
    side.pan = 100
    const heard = play(p, side)(4096)
    assert.ok(heard.samples.every((x) => x === 0))
    assert.ok(
      difference(
        signal.samples.map((x) => x / Math.SQRT2),
        heard.right
      ) < 1e-7
    )
    assert.deepEqual(play(p, side, 'input')(4096).samples, signal.samples)
  })

  test('opposite returns null and fade back through zero ' + where, () => {
    const p = build('Null')
    const part = addPart(p, 'osc', 'Tone', '', { shape: 0 }, { a: 0.1, s: 100 })
    const [, b] = insert(p, shared ? null : part, 'parallel').lanes
    const reference = play(copy(p))
    b.invert = 1
    const hear = play(p)
    const { samples, post } = hear(600)
    assert.ok(samples.every((x) => x === 0))
    reference(600)
    post({ type: 'panel', changes: [{ id: b.id, key: 'invert', value: 0, scope: '' }] })
    const fade = hear(512).samples
    const dry = reference(512).samples
    assert.ok(difference(dry.subarray(0, 32), fade.subarray(0, 32)) > 0.01)
    assert.deepEqual(dry.subarray(128), fade.subarray(128))
  })

  test('changing the plan ' + where + ' keeps the excitation and ringing history', () => {
    const { patch, part } = strike()
    const body = insert(patch, shared ? null : part, 'body', { mix: 100, decay: 530 })
    const original = play(copy(patch)),
      edited = play(patch)
    assert.deepEqual(edited(5000).samples, original(5000).samples)
    const { post } = edited(0)
    const split = chain.split(patch, body)
    const nested = chain.split(patch, body)
    insert(patch, chain.addPath(patch, nested), 'filter')
    post({ type: 'program', patch })
    const tail = edited(5021).samples
    assert.ok(tail.some((x) => Math.abs(x) > 1e-5))
    assert.deepEqual(tail, original(5021).samples)
    assert.throws(() => chain.move(patch, split, nested.lanes[1].fx), /itself/)
  })
}

test('a nested return is a normal modulation target and retains both strokes when borrowed', () => {
  const { patch, part, pad } = strike(true)
  const group = insert(patch, part, 'parallel')
  const filter = insert(patch, group.lanes[1], 'filter')
  const nested = chain.split(patch, filter)
  const lane = nested.lanes[0]
  const macro = addMod(patch, 'macro', 'Wind', { value: 60 })
  route(patch, macro, group.lanes[1], 'level', 70)
  route(patch, 'velocity', nested, 'mix', -26)
  route(patch, macro, filter, 'cut', 12)
  const saved = copy(patch)
  lane.level = 40
  assert.deepEqual(changes(saved, patch), [{ id: lane.id, key: 'level', value: 40, scope: '' }])
  lane.name = 'Wire'
  assert.equal(changes(saved, patch).length, 1)
  patch.local[pad.id + 'B'] = { [lane.id + '.level']: 90, [filter.id + '.cut']: 6200 }
  const render = (pad, alt) =>
    renderNote(validate(patch), { keys: [pad.key], pad: pad.id, alt, frames: 4800 })
  const a = render(pad, false),
    b = render(pad, true)
  assert.ok(difference(a, b) > 1e-4)

  replace(patch, filter, 'body')
  const clone = pastePad(patch, copyPad(patch, pad))
  const other = patch.parts[1].fx[0].lanes[1].fx[0].lanes[0]
  assert.notEqual(other.id, lane.id)
  replace(patch, other.fx[0], 'filter')
  assert.deepEqual(render(clone, false), a)
  assert.deepEqual(render(clone, true), b)
  chain.flatten(patch, group, [group.lanes[0]])
  clean(patch)
  assert.equal(patch.local[pad.id + 'B'], undefined)
  assert.deepEqual(render(clone, true), b)
})

test('the whole routing tree shares one budget', () => {
  const { patch, part } = strike()
  const group = insert(patch, part, 'parallel')
  const [first, last] = group.lanes
  const bad = copy(patch)
  bad.parts[0].fx[0].lanes.pop()
  assert.throws(() => validate(bad))
  group.lanes.reverse()
  assert.equal(changes(bad, patch), null)
  first.fx.push(last)
  assert.throws(() => validate(patch))
  first.fx.pop()
  for (let i = 3; i < limits.chain; i++) chain.addPath(patch, group)
  validate(patch)
  chain.addPath(patch, group)
  assert.throws(() => validate(patch))
})

test('moving a processor to the bus takes the chosen stroke, including parked controls', () => {
  const { patch, part, pad } = strike(true)
  const src = insert(patch, part, 'parallel')
  const lane = src.lanes[0]
  const filter = insert(patch, lane, 'filter')
  const shared = insert(patch, null, 'parallel')
  const macro = addMod(patch, 'macro', 'Wind')
  const sweep = route(patch, macro, filter, 'cut', 22)
  const gain = route(patch, macro, lane, 'level', -20)
  const scope = pad.id + 'B'
  patch.local[scope] = {
    [lane.id + '.level']: 37,
    [filter.id + '.cut']: 5900,
    [sweep.id + '.amount']: 11,
    [gain.id + '.amount']: -12,
    [part.amp.id + '.level']: -8
  }
  replace(patch, filter, 'body')
  chain.move(patch, src, shared.lanes[1].fx, 0, scope)
  clean(patch)
  validate(patch)
  assert.equal(lane.level, 37)
  assert.equal(gain.amount, -12)
  assert.deepEqual(patch.local[scope], { [part.amp.id + '.level']: -8 })
  replace(patch, filter, 'filter')
  validate(patch)
  assert.equal(filter.cut, 5900)
  assert.equal(patch.links.find((l) => l.id === sweep.id).amount, 11)
})

test('each keyboard zone meters its latest sounding note across a split', () => {
  const { patch, part: low } = strike()
  low.keyHigh = 59
  const high = addPart(patch, 'osc', 'Top')
  high.keyLow = 60
  const zones = [low, high]
    .flatMap((part) => insert(patch, part, 'parallel').lanes.map((lane) => lane.id))
    .sort()
  const player = engine(48000)
  player.message({ type: 'program', patch: validate(patch), restart: true })
  for (const key of [49, 53, 66, 73]) player.message({ type: 'on', key, id: 'k' + key, v: 98 })
  const play = () => {
    player.render(new Float32Array(128), new Float32Array(128))
    const { levels } = player.info()
    return Object.keys(levels)
      .filter((id) => levels[id].output > 0)
      .sort()
  }
  assert.deepEqual(play(), zones)
  player.message({ type: 'off', id: 'k53', cut: true })
  player.message({ type: 'off', id: 'k73', cut: true })
  for (let i = 0; i < 4; ++i) play()
  assert.deepEqual(play(), zones)
})

test('assignment spans use the same depth, scale and tuning as the player', () => {
  const { patch, part, pad } = strike(true)
  const group = insert(patch, part, 'parallel')
  const level = group.lanes[1]
  level.level = 0
  const filter = insert(patch, level, 'filter', { cut: 1100 })
  const source = addMod(patch, 'env')
  const depth = addMod(patch, 'macro', 'Depth', { value: 50 })
  const accent = route(patch, source, level, 'level', 90, depth)
  const sweep = route(patch, 'random', filter, 'cut', -12)
  const pitch = route(patch, depth, filter, 'q', -80)
  patch.local[pad.id + 'B'] = {
    [accent.id + '.amount']: 30,
    [sweep.id + '.scale']: 1,
    [filter.id + '.cut']: 800
  }

  const s = new Session(patch)
  const span = (link) => reach(s, s.byId.get(link.id))
  assert.deepEqual(span(accent), [0, 45])
  assert.deepEqual(span(sweep), [550, 2200])
  assert.deepEqual(span(pitch), [0, 20])
  s.select(pad.id, 'B')
  assert.deepEqual(span(accent), [0, 15])
  assert.deepEqual(span(sweep), [400, 800])
  s.update(s.byId.get(depth.id), 'value', 25)
  assert.deepEqual(span(accent), [0, 7.5])
  s.update(s.byId.get(level.id), 'on', 0)
  assert.equal(span(accent), undefined)
  s.select(pad.id, 'A')
  assert.deepEqual(span(accent), [0, 22.5])
  s.update(s.byId.get(accent.id), 'on', 0)
  assert.equal(span(accent), undefined)
})

test('a moving stereo return carries its delay line through a live split and a solo', () => {
  const { patch, part } = strike()
  const direct = play(copy(patch))()
  const chorus = insert(patch, null, 'chorus', { mix: 0, feedback: 64 })
  const zero = play(copy(patch))()
  assert.deepEqual(zero.samples, direct.samples)
  assert.deepEqual(zero.right, direct.right)
  chorus.mix = 81
  const reference = play(copy(patch))
  const edited = play(patch)
  const a = reference(3523)
  const b = edited(3523)
  assert.deepEqual(b.samples, a.samples)
  assert.deepEqual(b.right, a.right)
  assert.ok(difference(a.samples, a.right) > 1e-4)
  const pos = () => b.info().cursor[chorus.id]
  assert.ok(pos() > 0)
  const group = chain.split(patch, chorus)
  b.post({ type: 'program', patch })
  const pathTail = edited(2063)
  const expected = reference(2063)
  assert.ok(pathTail.samples.some((x) => Math.abs(x) > 1e-4))
  assert.deepEqual(pathTail.samples, expected.samples)
  assert.deepEqual(pathTail.right, expected.right)
  b.post({ type: 'solo', id: part.id })
  edited(521)
  reference(521)
  assert.ok(Math.abs(pos() - (521 * chorus.rate) / 48000) < 1e-8)
  b.post({ type: 'solo', id: '' })
  edited(256)
  reference(256)
  const returned = edited(771)
  const uninterrupted = reference(771)
  assert.deepEqual(returned.samples, uninterrupted.samples)
  assert.deepEqual(returned.right, uninterrupted.right)
  assert.equal(pos(), uninterrupted.info().cursor[chorus.id])
  assert.ok(group.lanes[0].fx.includes(chorus))
})

test('a stereo insert moves between shared paths and retains parked controls', () => {
  const { patch, part } = strike()
  const group = insert(patch, null, 'parallel')
  const effect = insert(patch, group.lanes[1], 'chorus')
  const oldControl = route(patch, 'velocity', effect, 'depth', 4)
  const nested = chain.split(patch, effect)
  const before = copy(patch)
  assert.throws(() => insert(patch, part, 'chorus'), /stereo/)
  assert.throws(() => chain.move(patch, group, part.fx), /stereo/)
  assert.throws(() => chain.move(patch, nested, part.fx), /stereo/)
  assert.throws(() => chain.move(patch, effect, part.fx), /stereo/)
  assert.deepEqual(patch, before)
  const malformed = copy(patch)
  malformed.parts[0].fx = malformed.bus.splice(0)
  assert.throws(() => validate(malformed))
  replace(patch, effect, 'drive')
  chain.move(patch, nested, part.fx)
  validate(patch)
  assert.throws(() => replace(patch, effect, 'chorus'), /exchange/)
  chain.move(patch, nested, group.lanes[0].fx)
  replace(patch, effect, 'chorus')
  assert.deepEqual(patch.links, [oldControl])
  validate(patch)
})

test('solo meters follow the isolated sum and forget unheard peaks', () => {
  const { patch } = strike()
  const silent = addPart(patch, 'osc', 'Off', '', { level: 0 })
  const lane = insert(patch, null, 'parallel').lanes[0]
  const render = play(patch)
  const { post, info } = render(128)
  post({ type: 'solo', id: silent.id })
  render(512)
  assert.deepEqual(info().levels, {})
  post({ type: 'solo', id: '' })
  assert.deepEqual(info().levels, {})
  render(128)
  assert.ok(info().levels[lane.id].input > 0)
})

test('power fades the wet signal and discards the history of a silent subtree', () => {
  const { patch } = strike()
  const body = insert(patch, null, 'body', { mix: 100, decay: 1100 })
  const group = chain.split(patch, body)
  const nested = chain.split(patch, body)
  const reference = play(patch)
  reference(2400)
  const fade = reference(256).samples.map((sample, i) => sample * Math.max(0, 1 - (i + 1) / 96))
  assert.ok(fade.some((x) => Math.abs(x) > 1e-4))

  for (const node of [body, nested.lanes[0], nested, group.lanes[0], group]) {
    const render = play(patch)
    const { post } = render(2400)
    const power = (value) =>
      post({ type: 'panel', changes: [{ id: node.id, key: 'on', value, scope: '' }] })
    power(0)
    assert.ok(difference(render(256).samples, fade) < 1e-6)
    render(12000)
    power(1)
    const tail = render(4096)
    for (const side of [tail.samples, tail.right]) assert.ok(side.every((x) => x === 0))
  }
})

test('a zero fader runs the effect and a disabled return leaves its sibling alone', () => {
  const { patch } = strike()
  const chorus = insert(patch, null, 'chorus', { mix: 100, time: 11, depth: 0, feedback: 74 })
  const [path, second] = chain.split(patch, chorus).lanes
  second.level = 45
  insert(patch, second, 'body', { mix: 100, decay: 1100 })
  const normal = play(copy(patch))
  const zero = play(copy(patch))
  const off = play(copy(patch))
  path.on = 0
  const other = play(patch)
  const toggle = (render, key) => {
    const { post } = render(2222)
    const set = (value) =>
      post({ type: 'panel', changes: [{ id: path.id, key, value, scope: '' }] })
    set(0)
    render(1313)
    set(key === 'on' ? 1 : 100)
    return render(2000).samples
  }
  normal(3535)
  other(3535)
  const both = normal(2000).samples
  const only = other(2000).samples
  assert.ok(difference(both, only) > 1e-5)
  assert.deepEqual(toggle(zero, 'level').subarray(128), both.subarray(128))
  assert.deepEqual(toggle(off, 'on'), only)
})

test('headphones can reach a path inside a disabled mixer', () => {
  const { patch } = strike()
  const effect = insert(patch, null, 'body', { mix: 100, decay: 1000 })
  const expected = play(patch)().samples
  const group = chain.split(patch, effect)
  const lane = group.lanes[0]
  group.on = lane.on = 0
  for (const target of [lane, effect]) {
    assert.deepEqual(play(patch, target)().samples, expected)
  }
})

test('room reflections follow the editor and keep their tail through a live split', () => {
  const { patch, part } = strike()
  part.amp.pan = -100
  const dry = play(patch)(2000)
  const room = insert(patch, null, 'room', { mix: 0, width: 100 })
  assert.deepEqual(play(patch)(2000).samples, dry.samples)

  room.mix = 100
  const { arrivals, decay, treble } = math.room(room)
  assert.ok(treble < decay)
  assert.equal(math.room({ ...room, damp: 0 }).treble, decay)
  const original = play(copy(patch))
  const edited = play(patch)
  const { samples, right, post } = edited(3813)
  const first = (a) => a.findIndex((x) => x !== 0)
  assert.equal(first(samples) - first(dry.samples), Math.round(arrivals[0] * 48))
  assert.equal(first(dry.right), -1)
  assert.ok(first(right) > first(samples))
  assert.deepEqual(samples, original(3813).samples)
  chain.split(patch, room)
  post({ type: 'program', patch })
  const expected = original(3773)
  const tail = edited(3773)
  for (const side of ['samples', 'right']) {
    assert.ok(tail[side].some((x) => Math.abs(x) > 1e-4))
    assert.deepEqual(tail[side], expected[side])
  }
})

test('put a run of processors on equal returns and retain their modulation and neighbours', () => {
  const { patch, part } = strike()
  const start = insert(patch, part, 'drive')
  const bank = ['edge', 'transistor', 'filter', 'sweep'].map((kind) => insert(patch, part, kind))
  const end = insert(patch, part, 'drive')
  const link = route(patch, 'velocity', bank[2], 'cut', 13)
  const before = copy(patch)
  const stage = chain.split(patch, bank[0], bank.length)
  assert.ok(chain.equalBranches(patch, stage))
  assert.deepEqual(part.fx, [start, stage, end])
  assert.deepEqual(
    stage.lanes.map((l) => l.fx),
    bank.map((f) => [f])
  )
  assert.deepEqual(
    stage.lanes.map((l) => l.level),
    [25, 25, 25, 25]
  )
  assert.equal(patch.links[0], link)
  assert.equal(chain.parallelAt(patch, { owner: part, index: 2 }), stage)
  assert.equal(chain.parallelAt(patch, { owner: part, index: 3 }), stage)
  assert.equal(chain.parallelAt(patch, { owner: part }), undefined)
  validate(patch)
  chain.flatten(patch, stage)
  assert.deepEqual(play(patch)().samples, play(before)().samples)
})

test('edited branch levels and their connections need an explicit mixer removal', () => {
  const { patch, part } = strike()
  const first = insert(patch, part, 'edge')
  insert(patch, part, 'comb')
  const stage = chain.split(patch, first, 2)
  const [lane] = stage.lanes
  assert.ok(chain.equalBranches(patch, stage))
  lane.level = 20
  assert.ok(!chain.equalBranches(patch, stage))
  lane.level = 50
  route(patch, 'velocity', lane, 'level', 20)
  assert.ok(!chain.equalBranches(patch, stage))
})

test('another return stays next to the current branch rather than splitting its last processor', () => {
  const { patch, part } = strike()
  const outer = insert(patch, part, 'parallel')
  const rim = outer.lanes[1]
  const inner = insert(patch, rim, 'parallel')
  assert.equal(chain.parallelAt(patch, { owner: rim }), outer)
  assert.equal(chain.parallelAt(patch, { owner: inner.lanes[0] }), inner)
  assert.equal(chain.parallelAt(patch, { owner: part.sources[0] }), undefined)
  insert(patch, part, 'parallel')
  assert.equal(chain.parallelAt(patch, { owner: part, index: 2 }), undefined)
  const prior = copy(patch)
  assert.throws(() => chain.split(patch, outer, 3), /adjacent/)
  assert.deepEqual(patch, prior)
})
