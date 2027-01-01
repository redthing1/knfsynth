'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { host } = require('./support/host.cjs')
const { math, renderNote } = require('./setup.cjs')
const { fields, oscillators } = require('../../src/knf/patch/catalog.js')
const { groups } = require('../../src/editor/model/groups.js')
const { play, difference } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const { Session } = require('../../src/editor/model/session.js')
const {
  addMod,
  addPart,
  addPad,
  addSource,
  insert,
  remove,
  replace,
  route
} = require('../../src/editor/model/compose.js')
const { copySource, pasteSource, copyParts, paste } = require('../../src/editor/model/transfer.js')
const { exchangePlan } = require('../../src/editor/model/exchange.js')
const { branch } = require('../../src/editor/model/branch.js')
const { companionChoice, tuningChoice, listenSettings } = require('../../src/editor/model/choices.js')
const { keyIntervals } = require('../../src/editor/model/intervals.js')
const { addWire, canFollow, oscillatorInputs } = require('../../src/editor/model/oscillators.js')
const { copy } = require('../../src/editor/model/patch.js')
const { media, validate } = require('../../src/editor/model/material.js')

function voice() {
  const p = build('Companions')
  addPart(p, 'osc', 'Pair', '', { pitch: 7, width: 0, ratio: 1.25 }, { a: 0.1, s: 100 })
  const s = new Session(p)
  const b = s.p.parts[0]
  const top = b.sources[0]
  const low = companionChoice(s, b, top, 'sine').commit()
  return { s, p: s.p, b, top, low }
}

test('the lower voice follows tuning and modulation independently of the sounding stack', () => {
  const { p, b, top, low } = voice()
  assert.equal(low.pitch, -12)
  assert.equal(low.follows, top.id)
  Object.assign(top, { level: 0, unison: 8, detune: 22, wander: 5 })
  const moving = route(p, 'velocity', top, 'pitch', 6)
  const held = play(p)(8400)
  top.on = 0
  assert.deepEqual(play(p)(8400).samples, held.samples)

  delete low.follows
  Object.assign(low, { pitch: top.pitch - 12, ratio: top.ratio })
  moving.to = low.id
  assert.deepEqual(play(p)(8400).samples, held.samples)
  assert.deepEqual(held.samples, held.right)
  assert.equal(b.sources.length, 2)
})

test('a matching sub keeps tone and its gestures without copying the stack or FM chain', () => {
  const p = build('Saw')
  const b = addPart(p, 'osc', 'Top', '', { pitch: 7, cents: -11, ratio: 1.5, shape: 2, skew: 68 })
  const [top] = b.sources
  Object.assign(top, { sub: 20, phase: 35, restart: 1, pan: 28, width: 12 })
  Object.assign(top, { unison: 8, detune: 21, wander: 3 })
  const carrier = addSource(p, b, 'formant')
  const wire = addWire(p, b, top, carrier)
  top.follows = carrier.id
  addSource(p, b, 'pulse', {}, top, { link: 1 })
  const via = addMod(p, 'macro', 'Touch')
  const motion = route(p, 'velocity', top, 'skew', -27, via, {
    viaAmount: 43,
    curve: -25,
    scale: 1
  })
  for (const key of ['pitch', 'phase', 'pan', 'sub', 'detune']) route(p, 'wheel', top, key, 1)
  route(p, 'wheel', wire, 'depth', 1)

  const s = new Session(p)
  const current = s.byId.get(top.id)
  const sine = companionChoice(s, s.group[0], current, 'sine').hear().parts[0].sources.at(-1)
  const choice = companionChoice(s, s.group[0], current, 'sub')
  const trial = choice.hear().patch
  assert.deepEqual(s.p, p)
  const sub = choice.commit()
  assert.deepEqual(s.p, trial)
  assert.equal(s.group[0].sources.length, 4)
  assert.deepEqual(s.p.mods, p.mods)
  assert.deepEqual(sub, { ...sine, shape: 2, skew: 68 })

  const [link] = s.p.links.filter((l) => l.to === sub.id)
  assert.equal(s.p.links.length, p.links.length + 1)
  assert.deepEqual(link, { ...motion, to: sub.id, id: link.id })
  assert.notEqual(link.id, motion.id)
  assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)
  s.undo()
  assert.deepEqual(s.p, p)
  s.undo(true)
  s.update(s.byId.get(link.id), 'amount', 12)
  assert.equal(s.byId.get(motion.id).amount, -27)
})

test('an inverted voice follows pitch once and cancels at matching phase', () => {
  for (const kind of oscillators) {
    const patch = build('Pair')
    const part = addPart(patch, kind, 'Stack', '', {
      pitch: -5,
      level: 33,
      pan: 17,
      unison: 3,
      phase: 85,
      invert: 1
    })
    route(patch, 'velocity', part.sources[0], 'pitch', 4)
    const s = new Session(patch)
    const [b] = s.group
    const [tone] = b.sources
    const choice = companionChoice(s, b, tone, 'invert')
    const preview = choice.hear().patch
    const mirror = choice.commit()
    assert.deepEqual(s.p, preview)
    assert.equal(mirror.follows, tone.id)
    assert.equal(mirror.pitch, 0)
    assert.equal(mirror.phase, 10)
    assert.equal(mirror.invert, 0)
    assert.equal(s.p.links.length, 1)
    assert.ok(Math.max(...play(s.p)(3200).samples) > 0.01)
    mirror.phase = tone.phase
    const nulling = play(s.p)(3200)
    for (const channel of [nulling.samples, nulling.right])
      assert.ok(
        channel.every((v) => Math.abs(v) < 2e-8),
        kind
      )
  }
})

test('adding and redoing a mirror on a held note starts at the current phase', () => {
  const p = build('Turning')
  addPart(p, 'osc', 'Saw', '', { shape: 2, width: 0, unison: 3, phase: 11 })
  const a = host(p)
  const s = new Session(p, (type, edit) => {
    if (type === 'structure') a.post({ type: 'program', patch: s.p, phases: edit.phases })
  })
  a.on(48)
  a.render(6016)
  const [b] = s.group
  const mirror = companionChoice(s, b, b.sources[0], 'invert').commit()
  const check = () => {
    a.render(2048)
    assert.ok(Math.abs(a.info().tuning[mirror.id].phase - 0.25) < 1e-8)
  }
  check()
  s.undo()
  a.render(1140)
  s.undo(true)
  check()
})

test('the pair trace includes the stereo mixer and survives the next oscillator query', () => {
  const p = build('Stereo')
  const [tone] = addPart(p, 'osc', 'Saw', '', { shape: 2, width: 0, level: 50 }).sources
  const frame = { tone, rate: 48000, key: 48, periods: 2 }
  const raw = math.waveform(frame).samples.slice()
  const a = math.stereoWave(frame)
  tone.invert = 1
  tone.pan = 100
  const b = math.stereoWave(frame)
  assert.ok(a.left.every((v, i) => v === raw[i] * 0.5))
  assert.deepEqual(a.left, a.right)
  assert.ok(b.left.every((v) => v === 0))
  assert.ok(b.right.every((v, i) => Math.abs(v + a.left[i] * Math.SQRT2) < 1e-7))
  tone.on = 0
  const off = math.stereoWave(frame)
  assert.ok(off.right.every((v) => v === 0))
  assert.ok(math.waveform(frame).samples.some((v) => v !== 0))
})

test('an opposed pair shares the driver, mixer paths and gestures with independent depths', () => {
  const p = build('Comb')
  const part = addPart(p, 'wave', 'Top')
  const [tone] = part.sources
  const driver = addSource(p, part, 'osc', { level: 0 })
  const wire = addWire(p, part, driver, tone, { link: 1, depth: 37 })
  const dry = groups.addSources(p, part, [tone], 'Dry')
  const upper = groups.addBand(p, part, tone, 'Air')
  const send = groups.send(p, part, groups.add(p, [], 'Return'), { from: tone.id })
  const motion = addMod(p, 'lfo', 'Width')
  route(p, motion.id, wire, 'depth', -17)
  route(p, motion.id, send, 'level', 26)

  const s = new Session(p)
  const [b] = s.group
  const mirror = companionChoice(s, b, b.sources[0], 'invert').commit()
  const copy = b.wires[1]
  assert.equal(b.sources.length, 3)
  assert.equal(mirror.output, dry.id)
  assert.equal(mirror.bandOutput, upper.id)
  assert.equal(copy.from, driver.id)
  assert.equal(copy.to, mirror.id)
  assert.equal(copy.depth, 37)
  assert.equal(b.sends[1].from, mirror.id)
  assert.equal(s.p.mods.length, 1)
  const depths = s.p.links.filter((l) => [copy.id, b.sends[1].id].includes(l.to))
  assert.deepEqual(
    depths.map((l) => l.amount),
    [-17, 26]
  )
  assert.ok(depths.every((l) => l.from === motion.id))
  validate(s.p)
  s.undo()
  assert.deepEqual(s.p, p)
  s.undo(true)
  validate(s.p)
})

test('the opposed phase and sign follow each pad stroke or only the chosen one', () => {
  const p = build('Pair', 'Drum')
  const pad = addPad(p, 'Head', 43)
  const [tone] = addPart(p, 'pulse', 'Edge', pad.id, { phase: 8 }).sources
  p.local[pad.id + 'B'] = { [tone.id + '.phase']: 94, [tone.id + '.invert']: 1 }
  for (const scope of ['', 'B']) {
    const s = new Session(p)
    s.select(pad.id, scope)
    const mirror = companionChoice(s, s.group[0], s.byId.get(tone.id), 'invert').commit()
    validate(s.p)
    s.select(pad.id, 'B')
    assert.equal(s.val(mirror, 'phase'), 19)
    assert.equal(s.val(mirror, 'invert'), 0)
    s.select(pad.id, 'A')
    assert.equal(s.val(mirror, 'on'), scope ? 0 : 1)
    if (!scope) {
      assert.equal(s.val(mirror, 'phase'), 33)
      assert.equal(s.val(mirror, 'invert'), 1)
    }
  }
})

function pitchProbe() {
  const p = build('Slide')
  // A sine on each side, a quarter turn apart, gives the actual phase of the note.
  for (const pan of [-100, 100]) {
    const b = addPart(p, 'osc', 'Root', '', { level: 0, offsetHz: 3 }, { pan, a: 1, d: 1, s: 100 })
    const tone = addSource(p, b, 'osc', {
      shape: 0,
      width: 0,
      level: 40,
      phase: pan > 0 ? 25 : 0,
      pitch: 12,
      offsetHz: -1
    })
    tone.follows = b.sources[0].id
  }
  return p
}

function pitchAt([sine, cosine]) {
  const phase = (i) => Math.atan2(sine[i], cosine[i])
  const turn = 2 * Math.PI
  return (i) => (48000 * ((phase(i + 1) - phase(i) + turn) % turn)) / turn
}

test('a fast glide visits every fret and keeps fixed offsets on tuned oscillators', () => {
  const p = pitchProbe()
  Object.assign(p.main, { mode: 2, glide: 25 })
  for (const snap of [0, 65, 100]) {
    p.main.glideSnap = snap
    const play = (block) => {
      const a = host(p)
      a.on(45)
      a.render(971, block)
      a.on(69, 'b')
      return a.render(1300, block)
    }
    const output = play(47)
    assert.deepEqual(play(128), output)
    const hz = pitchAt(output)
    for (let i = 0; i < 1200; ++i) {
      const key = math.glideKey((i + 0.5) / 1200, 24, snap)
      const expected = 2 * (110 * 2 ** (key / 12) + 3) - 1
      assert.ok(Math.abs(hz(i) - expected) < 0.01)
    }
  }
})

test('a bent attack starts in tune and later readings join smoothly across blocks', () => {
  const p = pitchProbe()
  const play = (type, block) => {
    const a = host(p)
    const bend = (value) => a.post({ type, id: 'a', value })
    a.on(57)
    bend(1)
    const first = pitchAt(a.render(923, block))
    assert.ok(Math.abs(first(12) - (440 * 2 ** (1 / 12) + 5)) < 0.01)
    bend(0)
    a.render(757, block)
    bend(2)
    return a.render(900, block)
  }
  const output = play('keyTuning', 47)
  assert.deepEqual(play('bend', 128), output)
  const hz = pitchAt(output)
  for (let i = 0; i < 899; i++) {
    const progress = Math.min(1, (i + 0.5) / 757)
    assert.ok(Math.abs(hz(i) - (440 * 2 ** (progress / 6) + 5)) < 0.01)
  }
})

test('a detuned companion keeps a steady beat across octaves and follows pitch changes', () => {
  const p = build('Twins')
  const b = addPart(p, 'osc', 'Twin', '', { shape: 0, width: 0, level: 40 }, { a: 0.1, s: 100 })
  const root = b.sources[0]
  delete root.offsetHz
  const s = new Session(media.open(p).patch)
  const main = s.byId.get(root.id)
  assert.equal(main.offsetHz, 0)

  const action = companionChoice(s, s.group[0], main, 'twin')
  const heard = action.hear()
  const twin = action.commit()
  assert.deepEqual(heard.patch, s.p)
  assert.equal(twin.follows, main.id)
  assert.equal(twin.offsetHz, 0.8)
  for (const key of [33, 57, 81]) {
    const rate = 48000
    const frames = Math.round(rate / twin.offsetHz)
    const samples = renderNote(s.p, { frames, rate, keys: [key] })
    const peak = (at) => Math.max(...samples.subarray(at - 500, at + 500).map(Math.abs))
    // on each key, the two fundamentals cancel halfway through a single beat.
    assert.ok(peak(frames / 2) < 0.04 * peak(frames - 500))
  }
  main.offsetHz = -0.25
  main.cents = 11
  for (const kind of ['pulse', 'wave', 'formant', 'wrap', 'table', 'osc']) {
    replace(s.p, twin, kind)
    const reference = math.tuned(main, 220)
    assert.ok(Math.abs(reference - (220 * 2 ** (11 / 1200) - 0.25)) < 1e-8)
    assert.ok(Math.abs(math.tuned(twin, reference) - reference - 0.8) < 1e-8)
  }
  assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)
})

test('the tuning dial follows the played phase through an offset reversal', () => {
  const p = build('Phase')
  const b = addPart(p, 'osc')
  const from = b.sources[0]
  const to = addSource(p, b, 'osc', { follows: from.id, offsetHz: 2, phase: 25 })
  const render = play(p)
  const check = (frames, hz, phase) => {
    const { info, post } = render(frames)
    const clocks = info().tuning
    assert.ok(!clocks[from.id])
    assert.ok(Math.abs(clocks[to.id].hz - hz) < 1e-8)
    assert.ok(Math.abs(clocks[to.id].phase - phase) < 1e-8)
    return post
  }
  const post = check(6144, 2, 0.25 + (6144 * 2) / 48000)
  post({ type: 'panel', changes: [{ id: to.id, key: 'offsetHz', value: -1 }] })
  check(6144, -1, 0.25 + 6144 / 48000)
})

test('a harmonic sub owns the drawing and the depths of the chosen strokes', () => {
  const p = build('Harmonics', 'Drum')
  const pad = addPad(p, 'Head', 43)
  const [top] = addPart(p, 'wave', 'Edge', pad.id).sources
  top.frames[0][3] = 0.75
  const alternate = copy(top.frames)
  alternate[0][3] = 0.18
  const move = route(p, 'wheel', top, 'morph', 38)
  p.local[pad.id + 'B'] = {
    [top.id + '.frames']: alternate,
    [top.id + '.pitch']: -3,
    [top.id + '.unison']: 6,
    [move.id + '.amount']: -16
  }

  for (const scope of ['', 'B']) {
    const s = new Session(p)
    s.select(pad.id, scope)
    const sub = companionChoice(s, s.group[0], s.byId.get(top.id), 'sub').commit()
    const [link] = s.targets.get(sub.id + '.morph')
    assert.deepEqual(sub.frames, scope ? alternate : top.frames)
    assert.equal(link.amount, scope ? -16 : 38)
    assert.equal(sub.on, scope ? 0 : 1)
    s.select(pad.id, 'B')
    assert.equal(s.val(sub, 'on'), 1)
    assert.equal(s.val(sub, 'pitch'), -12)
    assert.equal(s.val(sub, 'unison'), 1)
    assert.equal(s.val(link, 'amount'), -16)
    assert.deepEqual(s.val(sub, 'frames'), alternate)
    assert.notEqual(s.val(sub, 'frames')[0], s.val(s.byId.get(top.id), 'frames')[0])
    assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)
  }
})

test('pitch and audio can run in opposite directions but neither graph admits a cycle', () => {
  const { s, p, b, top, low } = voice()
  const high = addSource(p, b, 'osc', { follows: low.id, pitch: 12, level: 0 })
  assert.equal(canFollow(b, top, high), false)
  assert.throws(() => tuningChoice(s, top, high))
  addWire(p, b, low, top, { depth: 21 })
  low.level = 0

  const linked = play(p)()
  delete low.follows
  low.pitch += top.pitch
  low.ratio = top.ratio
  assert.deepEqual(play(p)().samples, linked.samples)
  low.follows = top.id
  top.follows = high.id
  assert.throws(() => validate(p))
  delete top.follows
  high.follows = 'n3999'
  assert.throws(() => validate(p))
  high.follows = addPart(p, 'osc').sources[0].id
  assert.throws(() => validate(p))
})

test('the scope and the player agree on chained tuning even with silent references', () => {
  const { p, b, top, low } = voice()
  top.offsetHz = 0.75
  const mid = addSource(p, b, 'osc', { follows: top.id, ratio: 2, offsetHz: -0.25, on: 0 })
  low.follows = mid.id
  low.ratio = 0.75
  top.level = 0
  const plot = math.waveform({ tone: low, rate: 48000, inputs: [mid, top], key: 48 })
  const reference = 440 * 2 ** ((48 + 7 - 69) / 12) * 1.25 + 0.75
  const expected = (reference * 2 - 0.25) * 0.5 * 0.75
  assert.ok(Math.abs(plot.hz - expected) < 1e-6)
  const { samples } = play(p, low)(plot.samples.length)
  const start = 12
  const peak = (a) => Math.max(...a.subarray(start).map(Math.abs))
  const gain = peak(samples) / peak(plot.samples)
  assert.ok(gain > 0)
  assert.ok(samples.every((x, i) => i < start || Math.abs(x - plot.samples[i] * gain) < 1e-6))
})

test('a tuning reference travels with a borrowed source and does not double its sound', () => {
  const { p, b, top, low } = voice()
  route(p, 'velocity', top, 'cents', 17)
  route(p, 'velocity', top, 'level', 10)
  const group = copySource(p, b, low)
  const other = build('Borrowed')
  const layer = addPart(other, 'osc', 'Pair', '', { level: 0 }, { a: 0.1, s: 100 })
  const { node, sources } = pasteSource(other, group, layer)
  const ref = sources.find((m) => m.id === node.follows)
  assert.equal(ref.level, 0)
  assert.ok(ref.name.startsWith(top.name))
  top.level = 0
  for (const link of p.links) if (link.key === 'level') link.on = 0
  assert.deepEqual(play(other)().samples, play(p)().samples)
})

test('a carrier sees its input chain and just the pitch references it needs', () => {
  const { p, b, top, low } = voice()
  const driver = addSource(p, b, 'pulse', { follows: low.id })
  const carrier = addSource(p, b, 'table', { follows: top.id })
  const other = addSource(p, b, 'formant')
  const wire = addWire(p, b, driver, carrier)
  addWire(p, b, driver, other)
  addWire(p, b, carrier, other)
  const path = oscillatorInputs(b, carrier)
  assert.deepEqual(path.dry, [top])
  assert.deepEqual(new Set(path.inputs), new Set([driver, top, low, wire]))
  assert.deepEqual(oscillatorInputs(b, top), { coupled: true, driven: false, dry: [], inputs: [] })
})

test('exchanging engines keeps pitch links where possible and parks the rest', () => {
  const { p, b, top, low } = voice()
  replace(p, low, 'table')
  assert.equal(low.follows, top.id)
  assert.ok(exchangePlan(p, b, low, 'take').disconnect)
  replace(p, low, 'take')
  assert.equal(low.follows, undefined)
  replace(p, low, 'table')
  assert.equal(low.follows, top.id)
  replace(p, top, 'noise')
  assert.equal(low.follows, undefined)
  validate(p)
  const duplicate = paste(p, copyParts(p, [b]))
  const [copyTop, copyLow] = duplicate.sources
  replace(p, copyTop, 'osc')
  assert.equal(copyLow.follows, copyTop.id)
  assert.equal(low.follows, undefined)
  replace(p, top, 'osc')
  assert.equal(low.follows, top.id)
  remove(p, top)
  assert.equal(low.follows, undefined)
  validate(p)
})

test('tuning and the wire return together whichever oscillator wakes first', () => {
  for (const referenceFirst of [true, false]) {
    const { p, b, top, low } = voice()
    Object.assign(top, { unison: 5, detune: 24, restart: 1 })
    const wire = addWire(p, b, top, low, { link: 1, depth: 12 })
    route(p, 'velocity', wire, 'depth', 7)
    const before = play(p)(4096)
    const [first, second] = referenceFirst ? [top, low] : [low, top]

    replace(p, first, 'noise')
    replace(p, second, 'noise')
    replace(p, first, 'osc')
    assert.equal(low.follows, undefined)
    const saved = media.open(media.pack(p)).patch
    const [upper, lower] = saved.parts[0].sources
    replace(saved, referenceFirst ? lower : upper, 'osc')
    assert.equal(lower.follows, upper.id)
    assert.deepEqual(play(saved)(4096).samples, before.samples)
  }
})

test('a new pitch choice takes precedence over a returning loop', () => {
  const { p, b, top, low } = voice()
  const bass = addSource(p, b, 'osc', { follows: low.id })
  replace(p, low, 'noise')
  top.follows = bass.id
  replace(p, low, 'wrap')

  assert.equal(top.follows, bass.id)
  assert.equal(low.follows, top.id)
  assert.equal(bass.follows, undefined)
  validate(p)
})

test('separating a tuned pair preserves the link while splitting harmonics shares the reference', () => {
  const { p, b, top, low } = voice()
  replace(p, low, 'wave')
  const moved = addSource(p, b, 'osc')
  const upper = branch.split(p, b, low)
  assert.equal(upper.follows, top.id)
  const part = branch.separate(p, b, low)
  assert.deepEqual(b.sources, [moved])
  assert.deepEqual(part.sources, [top, low, upper])
  validate(p)
})

test('a sub audition on one pad stroke is the same edit as committing it and undoing works', () => {
  const p = build('Hit', 'Drum')
  const pad = addPad(p, 'Head', 43)
  addPart(p, 'pulse', 'Stick', pad.id)
  const s = new Session(p)
  s.select(pad.id, 'B')
  const b = s.p.parts[0]
  const sub = companionChoice(s, b, b.sources[0], 'sine')
  const before = copy(p)
  const hit = (patch, alt) => renderNote(patch, { pad: pad.id, keys: [48], frames: 3400, alt })
  const trial = sub.hear().patch
  assert.deepEqual(hit(p, false), hit(trial, false))
  assert.ok(difference(hit(p, true), hit(trial, true)) > 0.001)
  sub.commit()
  assert.deepEqual(s.p, trial)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('a frequency ratio, its gesture and its reference travel through every oscillator', () => {
  const { p, top, low, s } = voice()
  const ratio = s.param(top, 'ratio')
  assert.equal(ratio.parse(' 3:2 '), 1.5)
  assert.equal(ratio.parse('1,375'), 1.375)
  assert.ok(Number.isNaN(ratio.parse('3:0')))
  assert.ok(Number.isNaN(ratio.parse('3:2:1')))
  ratio.set(ratio.parse('7 / 6'))
  assert.equal(ratio.format(), '7:6')

  const bend = route(p, 'pressure', top, 'ratio', 1.5)
  top.width = 35
  const double = route(p, 'velocity', top, 'width', 20)
  const hz = math.tuned(top, 220)
  Object.assign(top, { on: 0 })
  const reference = play(p)().samples
  for (const kind of ['pulse', 'wave', 'table', 'formant', 'wrap', 'osc']) {
    replace(p, top, kind)
    assert.equal(low.follows, top.id)
    assert.equal(math.tuned(top, 220), hz)
    assert.ok(p.links.includes(bend))
    assert.equal(top.width, 35)
    assert.ok(p.links.includes(double))
    assert.deepEqual(play(p)().samples, reference)
    validate(p)
  }
})

test('tracking an interval sets the pitch that actually rings and undoes both changes together', () => {
  const p = build('Whistle')
  const b = addPart(p)
  const strike = insert(p, b, 'edge', { q: 97, type: 1, cut: 180, key: 25 })
  const lower = insert(p, b, 'transistor', { feedback: 98 })
  const off = insert(p, undefined, 'edge')
  const s = new Session(p)
  assert.equal(keyIntervals(s, off, 'cut'), undefined)
  assert.equal(keyIntervals(s, strike, 'q'), undefined)
  for (const [m, ratio] of [
    [strike, 6],
    [lower, 1.5]
  ]) {
    const target = keyIntervals(s, m, 'cut')
    assert.equal(target.name, 'Ring')
    target.set(ratio)
    assert.equal(m.key, 100)
    const next = keyIntervals(s, m, 'key')
    assert.equal(next.ratios[next.selected], ratio)
    for (const key of [38, 60, 72]) {
      const { ring } = math.filterPitches(m, key, 48000)
      assert.ok(Math.abs(ring / math.hz(key) - ratio) < 1e-7)
    }
  }
  s.undo()
  s.undo()
  const original = s.byId.get(strike.id)
  assert.deepEqual([original.cut, original.key], [180, 25])
})

test('a reversed comb tunes the first ring to the key while leaving its tap in place', () => {
  const p = build('Loop')
  const b = addPart(p)
  const comb = insert(p, b, 'comb', { feedback: -84, key: 0, ratio: 2.5, stretch: 75 })
  const s = new Session(p)
  const target = keyIntervals(s, comb, 'tune')
  assert.equal(target.name, 'Ring')
  const trial = listenSettings(s, comb, target.settings(1.5))
  const ringing = trial.parts[0].fx[0]
  for (const key of [40, 60, 79]) {
    const { cutoff, ring, second } = math.filterPitches(ringing, key, 48000)
    assert.ok(Math.abs(ring / math.hz(key) - 1.5) < 1e-7)
    assert.equal(cutoff, 2 * ring)
    assert.ok(Math.abs(second / cutoff - 2.5) < 1e-7)
  }
  assert.equal(comb.key, 0)
  target.set(1.5)
  assert.deepEqual(comb, ringing)
  const after = keyIntervals(s, comb, 'key')
  assert.equal(after.ratios[after.selected], 1.5)
})

test('tracking a resonator from one stroke keeps the other tuning intact', () => {
  const p = build('Bent wire', 'Drum')
  const pad = addPad(p, 'Wire', 42)
  const part = addPart(p, 'contact', 'Hit', pad.id)
  const wire = insert(p, part, 'string', { tune: 470, key: 21 })
  const s = new Session(p)
  s.select(pad.id, 'B')
  const target = keyIntervals(s, wire, 'tune')
  const trial = listenSettings(s, wire, target.settings(3))
  const tune = fields.string.indexOf('tune')
  const track = fields.string.indexOf('key')
  const moving = []
  moving[track] = 73
  const controls = { [wire.id]: moving }
  const played = (stroke) => trial.frame({ controls, scope: pad.id + stroke }).controls[wire.id]
  assert.equal(played('A')[tune], wire.tune)
  assert.equal(played('B')[tune], target.settings(3).tune)
  assert.equal(played('B')[track], 73)
  assert.equal(moving[tune], undefined)
  target.set(3)
  assert.ok(Math.abs(s.val(wire, 'tune') / math.hz(60) - 3) < 1e-8)
  assert.equal(s.val(wire, 'key'), 100)
  assert.deepEqual([wire.tune, wire.key], [470, 21])
  s.undo()
  assert.equal(s.val(s.byId.get(wire.id), 'key'), 21)
})
