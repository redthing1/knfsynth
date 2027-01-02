'use strict'
const test = require('node:test')
const a = require('node:assert/strict')
const { math, library, engine, renderNote } = require('./setup.cjs')
const { addPart, replace } = require('../../src/editor/model/compose.js')
const { create, build } = require('../../src/editor/model/create.js')
const { validate, media } = require('../../src/editor/model/material.js')
const { copy, lookup, read } = require('../../src/editor/model/patch.js')
const { ranges } = require('../../src/editor/model/ranges.js')
const { Session } = require('../../src/editor/model/session.js')
const { limits, keyRoles } = require('../../src/knf/patch/catalog.js')
const { compare, sound, diff } = require('./support/splits.cjs')
const { play } = require('./support/stereo.cjs')
const names = (s, v, k = 48) => s.group.filter((b) => math.zone(b, k, v)).map((b) => b.name)
test('Every velocity switches exactly one component and preserves the shell', () => {
  const s = new Session(library.get('hold').open().patch)
  for (const v of [1, 95, 102, 109, 127]) {
    const centre = s.group[1],
      edge = s.group[2]
    s.update(edge, 'velLow', v)
    const split = Math.max(2, v)
    a.equal(centre.velHigh, split - 1)
    a.equal(edge.velLow, split)
    for (let x = 1; x <= 127; x++)
      a.deepEqual(names(s, x), ['Shell', x < split ? 'Centre' : 'Edge'])
  }
  s.select(s.p.pads[2].id)
  for (let x = 1; x <= 127; x++) a.deepEqual(names(s, x), [x < 66 ? 'Light' : 'Full'])
  const { rows, kick } = compare()
  for (const r of rows) {
    if (r.v >= 95 && r.v < 109) a.ok(r.difference > 0.03)
    else a.equal(r.difference, 0)
    a.equal(r.shell, 0)
  }
  a.equal(kick.body, 0)
  a.ok(kick.difference > 0.04)
})
test('Shared audition follows each reachable stroke, explicit strokes can use any velocity', () => {
  const s = new Session(library.get('offcut').open().patch)
  const snare = s.p.pads.find((pad) => pad.name === 'Snare')
  s.select(snare.id)
  const cuts = () => ranges.comparisons(s, ranges.axis('vel'))
  const fades = [56, 76, 83, 84, 95, 96, 98, 113]
  const split = [62, 63, 79, 83, 84, 95, 96, 98, 113]
  a.deepEqual(cuts(), [split])

  const skin = s.group[0]
  s.select(snare.id, 'B')
  s.update(skin, 'velLow', 18)
  s.update(skin, 'velHigh', 49)
  a.deepEqual(cuts(), [[17, 18], [49, 50], fades])
  s.select(snare.id, 'A')
  s.update(skin, 'velLow', 26)
  a.deepEqual(cuts(), [[25, 26], fades])

  s.select(snare.id)
  a.deepEqual(cuts(), [[17, 18], [49, 50], split])
  s.update(snare, 'altMax', 49)
  a.deepEqual(cuts(), [[17, 18], [49, 50], fades])
  s.update(snare, 'altMax', 0)
  a.deepEqual(cuts(), [[25, 26], fades])
  s.update(snare, 'altMax', 127)
  a.deepEqual(cuts(), [[17, 18], [49, 50], fades])
})

test('a test velocity reads the played stroke without changing the shared curve', () => {
  const s = new Session(library.get('offcut').open().patch)
  const snare = s.p.pads.find((pad) => pad.name === 'Snare')
  s.select(snare.id, 'B')
  const skin = s.group[0]
  const split = snare.altMax
  s.update(skin, 'velLow', 18)
  a.equal(ranges.settings(s, skin, 127).velLow, 18)
  a.ok(ranges.accepts(s, { pad: snare.id, alt: true, velocity: 127 }))
  a.ok(!ranges.accepts(s, { pad: snare.id, alt: false, velocity: 127 }))
  a.ok(!ranges.accepts(s, { key: snare.key, velocity: split + 1 }))

  s.select(snare.id)
  a.ok(!ranges.accepts(s, { pad: snare.id, alt: true, velocity: 127 }))
  a.equal(ranges.settings(s, skin), skin)
  a.equal(ranges.settings(s, skin, split).velLow, 18)
  a.equal(ranges.settings(s, skin, split + 1).velLow, skin.velLow)
  a.ok(ranges.accepts(s, { key: snare.key, velocity: split }))
  a.ok(!ranges.accepts(s, { key: snare.key + 1, velocity: split }))
})

test('Joined drag has one history entry, undo and cancel cover both edges', () => {
  const s = new Session(library.get('hold').open().patch),
    original = copy(s.p)
  const ctl = s.param(s.group[1], 'velHigh')
  ctl.begin()
  ctl.set(70)
  ctl.set(82)
  ctl.end(true)
  a.deepEqual(s.p, original)
  a.equal(s.state.past.length, 0)
  ctl.begin()
  ctl.set(50)
  ctl.set(66)
  ctl.end()
  a.equal(s.state.past.length, 1)
  a.equal(s.group[2].velLow, 67)
  s.undo()
  a.deepEqual(s.p, original)
  s.linkRanges = false
  s.update(s.group[2], 'velLow', 90)
  a.deepEqual(names(s, 93), ['Shell', 'Centre', 'Edge'])
  s.update(s.group[2], 'velHigh', 64)
  a.equal(s.group[2].velHigh, 90)
  validate(s.p)
})
test('Linked edges and restoration honor independent values of each stroke', () => {
  const s = new Session(library.get('hold').open().patch),
    [shell, centre, edge] = s.group
  s.select(s.pad, 'B')
  s.update(centre, 'velHigh', 82)
  a.equal(s.val(edge, 'velLow'), 83)
  s.select(s.pad, 'A')
  a.equal(s.val(edge, 'velLow'), 109)
  s.select(s.pad, 'B')
  s.linkRanges = false
  s.update(shell, 'velLow', 95)
  s.update(shell, 'velHigh', 105)
  s.select(s.pad)
  s.update(shell, 'velHigh', 84)
  s.select(s.pad, 'B')
  s.clearLocal(shell, 'velHigh')
  a.equal(s.val(shell, 'velHigh'), 84)
  a.equal(s.val(shell, 'velLow'), 1)
  validate(s.p)
  s.update(shell, 'velLow', 67)
  s.select(s.pad)
  s.update(shell, 'velHigh', 60)
  a.equal(s.val(shell, 'velHigh'), 67)
  validate(s.p)
})
test('Equal-power fades only attenuate the inner sides of an overlap', () => {
  const l = create('part', 'n1', 'Low', { velHigh: 85, fade: 20 })
  const r = create('part', 'n2', 'High', { velLow: 66, fade: 20 })
  for (let v = 1; v <= 127; v++) {
    const gain = math.zone(l, null, v) ** 2 + math.zone(r, null, v) ** 2
    a.ok(Math.abs(gain - 1) < 0.000001)
  }
})
test('The played key selects the voice before transposition, glide or pitch bend', () => {
  const p = library.get('init').open().patch,
    b = p.parts[0],
    c = addPart(p, 'osc', 'Second')
  b.keyHigh = 59
  c.keyLow = 60
  const s = new Session(p)
  s.update(s.group[0], 'keyHigh', 61)
  a.equal(s.group[1].keyLow, 62)
  s.p.main.tune = 18
  const dsp = engine(44100),
    x = new Float32Array(512)
  dsp.message({ type: 'program', patch: s.p })
  dsp.message({ type: 'bend', value: 2 })
  for (const key of [40, 61, 62, 75]) {
    dsp.message({ type: 'on', id: 'k' + key, key, v: 90 })
    dsp.render(x, x)
    const info = dsp.info()
    a.deepEqual(info.parts, [key <= 61 ? b.id : c.id])
    if (key > 61) {
      a.equal(info.timing[b.id].pitch, 81)
      a.equal(info.timing[c.id].pitch, key + 20)
    }
  }
})
test('Chord roles select all matching pitches, independent of key order', () => {
  const p = library.get('init').open().patch
  const play = (role, keys) => {
    p.parts[0].keyRole = role
    return renderNote(p, { keys, frames: 4096 })
  }
  const chord = [63, 74, 60, 51, 68]
  a.deepEqual(play(keyRoles.lowest, chord), play(keyRoles.all, [51]))
  a.deepEqual(play(keyRoles.inner, chord), play(keyRoles.all, [63, 60, 68]))
  a.deepEqual(play(keyRoles.highest, chord), play(keyRoles.all, [74]))
})

test('Held keys change parts while released notes keep their last role', () => {
  const p = library.get('init').open().patch
  const [low, inner, high] = [p.parts[0], addPart(p), addPart(p)]
  low.keyRole = keyRoles.lowest
  inner.keyRole = keyRoles.inner
  high.keyRole = keyRoles.highest
  for (const b of p.parts) b.amp.r = 90
  p.main.tune = -7
  const dsp = engine(48000)
  dsp.message({ type: 'program', patch: media.open(media.pack(p)).patch })
  const press = (key) => dsp.message({ type: 'on', id: 'k' + key, key, v: 30 + key })
  const lift = (key) => dsp.message({ type: 'off', id: 'k' + key })
  const keys = (ms = 40) => {
    const samples = new Float32Array(48 * ms)
    dsp.render(samples, samples)
    const { timing } = dsp.info()
    for (const hit of Object.values(timing)) {
      a.equal(hit.pitch, hit.key - 7)
      a.equal(hit.velocity, hit.key + 30)
    }
    return p.parts.map((b) => timing[b.id]?.key)
  }
  press(60)
  a.deepEqual(keys(), [60, undefined, 60])
  press(48)
  a.deepEqual(keys(), [48, undefined, 60])
  press(69)
  a.deepEqual(keys(), [48, 60, 69])
  const age = dsp.info().timing[inner.id].age
  a.equal(age, 120)
  lift(60)
  a.deepEqual(keys(), [48, 60, 69])
  a.deepEqual(keys(100), [48, undefined, 69])
  lift(69)
  a.deepEqual(keys(150), [48, undefined, 48])
})

test('A higher key outside the zone fades the held note across block boundaries', () => {
  const p = library.get('init').open().patch
  Object.assign(p.parts[0], { keyRole: keyRoles.highest, keyHigh: 48 })
  const render = (...blocks) => {
    const read = play(p)
    const { post } = read(921)
    post({ type: 'on', key: 60, v: 96, id: 'high' })
    const down = blocks.flatMap((n) => [...read(n).samples])
    post({ type: 'off', id: 'high' })
    const up = blocks.flatMap((n) => [...read(n).samples])
    return { down, up }
  }
  const { down, up } = render(2048)
  a.deepEqual(render(17, 437, 134, 858, 602), { down, up })
  a.ok(down.slice(256, 512).some(Boolean))
  a.ok(down.slice(-512).every((x) => x === 0))
  a.ok(up.slice(-512).some(Boolean))
})

test('Audio is packed once, parked and alternate takes survive structural changes', () => {
  const s = new Session(library.get('hold').open().patch)
  const m = s.group[1].sources[0]
  s.select(s.pad, 'B')
  s.reshape(m, (a) => (a.id = 'deepTap'))
  const before = copy(s.p)
  replace(s.p, m, 'osc')
  const file = copy(media.pack(s.p))
  a.equal(file.recordings.length, 8)
  a.equal(media.active(s.p).length, 6)
  a.ok(JSON.stringify(s.p).length < 18000)
  const p = media.open(file).patch,
    restored = lookup(p, m.id)
  replace(p, restored, 'take')
  a.equal(restored.asset.id, 'centre')
  a.equal(read(p, restored, 'asset', s.local).id, 'deepTap')
  validate(p)
  for (const v of [70, 122]) a.deepEqual(sound(p, 'Snare', v), sound(before, 'Snare', v))
})
test('structural edits verify parked material and the complete save size without decoding again', () => {
  const p = library.get('hold').open().patch
  const source = p.parts[1].sources[0]
  replace(p, source, 'osc')
  const packed = media.pack(p)
  const size = Buffer.byteLength(JSON.stringify(packed))
  const limit = limits.fileBytes
  try {
    limits.fileBytes = size - 1
    a.throws(() => validate(p), /too large/)
    limits.fileBytes = size
    a.equal(validate(p), p)
  } finally {
    limits.fileBytes = limit
  }

  const parked = source.variants.take.asset
  parked.extra = 1
  a.throws(() => validate(p), /Invalid sample/)
  delete parked.extra
  const original = parked.id
  parked.id = 'missing'
  a.throws(() => validate(p), /Missing recording/)
  parked.id = original
  a.equal(validate(p), p)
  a.deepEqual(media.pack(p), packed)
})
test('Two open patches can use the same local recording ID without sharing the wrong sound', () => {
  const p = library.get('hold').open().patch,
    before = sound(p, 'Snare', 100)
  const file = media.pack(p)
  const centre = file.recordings.find((r) => r.id === 'centre')
  centre.pcm = media.rows.get('deep').pcm
  a.notEqual(centre.pcm, media.rows.get('centre').pcm)
  const input = copy(file)
  const moved = media.open(file).patch
  const size = media.rows.size
  a.deepEqual(file, input)
  a.deepEqual(media.open(file).patch, moved)
  a.equal(media.rows.size, size)
  a.equal(
    media.pack(moved).recordings.find((r) => r.id === moved.parts[1].sources[0].asset.id).name,
    centre.name
  )
  a.notEqual(moved.parts[1].sources[0].asset.id, 'centre')
  a.deepEqual(sound(p, 'Snare', 100), before)
  a.ok(diff(sound(moved, 'Snare', 100), before) > 0.001)
  const wrong = copy(media.pack(p))
  wrong.recordings.pop()
  a.throws(() => media.open(wrong).patch, /Missing/)
  const damaged = copy(media.pack(p))
  damaged.recordings[1].pcm = 'AAAA'
  a.throws(() => media.open(damaged).patch)
})
test('A delayed beater preserves its first samples across audio block boundaries', () => {
  const p = build('Impulse')
  const data = new Float32Array(21)
  data[6] = 0.55
  data[16] = -0.25
  const id = media.fromBuffer(
    {
      numberOfChannels: 1,
      length: data.length,
      sampleRate: 48000,
      duration: 21 / 48000,
      getChannelData: () => data
    },
    'Probe'
  )
  const b = addPart(
    p,
    'take',
    'Click',
    '',
    { asset: { id }, track: 0, fade: 0 },
    { s: 100, a: 0.1, r: 4, length: 80 }
  )
  const render = () => renderNote(p, { keys: [48], frames: 4096 })
  const indices = (x) =>
    Array.from(x, (z, i) => (Math.abs(z) > 1e-5 ? i : -1)).filter((i) => i >= 0)
  for (const delay of [0, 1, 7, 45, 64, 87, 130, 1978]) {
    b.amp.wait = delay / 48
    a.deepEqual(indices(render()), [delay + 6, delay + 16])
  }
  b.amp.wait = 0
  Object.assign(b.sources[0], { start: 100, end: 0 })
  a.deepEqual(indices(render()), [4, 14])
  b.sources[0].clock = 1
  a.deepEqual(indices(render()).slice(0, 4), [4, 14, 25, 35])
  b.sources[0].clock = 2
  a.deepEqual(indices(render()).slice(0, 4), [4, 14, 27, 37])
  b.sources[0].pitch = 12
  // At twice the speed the antialias filter spreads each impulse around its peak.
  const first = render().subarray(0, Math.ceil(data.length / 2))
  a.equal(first.indexOf(Math.min(...first)), 2)
  a.equal(first.indexOf(Math.max(...first)), 7)
})
test('Old files gain full ranges and their existing MIDI split without reshaping the sound', () => {
  const p = library.get('kit').open().patch
  for (const b of p.parts)
    for (const k of ['velHigh', 'velLow', 'keyHigh', 'keyLow', 'fade', 'keyFade', 'keyRole'])
      delete b[k]
  for (const d of p.pads) delete d.altMax
  a.deepEqual(media.open(p).patch, library.get('kit').open().patch)
})

function keyboardSplit() {
  const p = library.get('init').open().patch
  p.parts[0].keyHigh = 44
  addPart(p, 'osc', 'Open').keyLow = 45
  return p
}

test('range entry and the keyboard agree on note names and inclusive edges', () => {
  const s = new Session(keyboardSplit())
  const [low, high] = s.group
  const start = s.param(high, 'keyLow')
  start.set(start.parse('F3'))
  a.equal(start.value, 53)
  a.equal(start.parse('53'), 53)
  a.equal(s.param(low, 'keyHigh').format(), 'E3')
  a.equal(ranges.missed(low, 53), 'Key ≤ E3')
  a.equal(ranges.missed(high, 52), 'Key ≥ F3')
  a.equal(ranges.missed(high, 53), '')

  s.update(high, 'velLow', 66)
  s.update(high, 'fade', 30)
  a.equal(ranges.missed(high, null, 65), 'Velocity ≥ 66')
  a.equal(ranges.missed(high, 53, 66), '')
  const gain = math.zone(ranges.settings(s, high, 75), 53, 75)
  a.ok(gain > 0 && gain < 1)
})

test('adjoining fades share one set of playable comparisons', () => {
  const s = new Session(keyboardSplit())
  const [low, high] = s.group
  const keys = () => ranges.comparisons(s, ranges.axis('key'))
  s.update(low, 'keyFade', 15)
  a.deepEqual(keys(), [[37, 38, 45, 52, 53]])
  s.update(high, 'keyFade', 0)
  a.deepEqual(keys(), [[44, 45]])

  s.update(high, 'velLow', 66)
  s.update(high, 'fade', 30)
  a.deepEqual(ranges.comparisons(s, ranges.axis('vel')), [[65, 66, 80, 96]])
  s.update(high, 'velHigh', 69)
  a.deepEqual(ranges.comparisons(s, ranges.axis('vel')), [[65, 66, 67, 68, 69, 70]])
})

test('Join keeps the width and centre of a keyboard fade editable in one gesture', () => {
  const s = new Session(keyboardSplit())
  const [low, high] = s.group
  a.deepEqual(ranges.comparisons(s, ranges.axis('key')), [[44, 45]])
  const fade = s.param(high, 'keyFade')
  const before = copy(s.p)
  fade.begin()
  for (let width = 0; width <= 63; width++) {
    fade.set(width)
    a.equal(low.keyFade, width)
    a.equal(high.keyFade, width)
    a.equal(low.keyHigh - high.keyLow + 1, width)
    for (let key = 0; key < 128; key++) {
      const energy = math.zone(low, key, null) ** 2 + math.zone(high, key, null) ** 2
      a.ok(Math.abs(energy - 1) < 0.000001)
    }
  }
  fade.end(true)
  a.deepEqual(s.p, before)
  a.equal(s.state.past.length, 0)

  s.update(low, 'keyFade', 1)
  a.equal(low.keyHigh, 45)
  a.equal(high.keyLow, 45)
  const middle = copy(s.p)
  const split = s.param(low, 'keyHigh')
  split.begin()
  split.set(64)
  split.set(72)
  split.end()
  a.equal(high.keyLow, 72)
  a.equal(s.state.past.length, 2)
  s.undo()
  a.deepEqual(s.p, middle)
  s.undo()
  a.deepEqual(s.p, before)
})

test('Fade edges stop at the last unblended key and unjoined layers stay independent', () => {
  const s = new Session(keyboardSplit())
  const [low, high] = s.group
  s.update(low, 'keyFade', 20)
  s.update(high, 'keyLow', 0)
  a.equal(high.keyLow, 1)
  a.equal(low.keyHigh, 20)
  s.update(low, 'keyHigh', 127)
  a.equal(low.keyHigh, 126)
  a.equal(high.keyLow, 107)
  s.linkRanges = false
  s.update(high, 'keyFade', 0)
  a.equal(low.keyFade, 20)
  a.equal(high.keyLow, 107)
  validate(s.p)
  const p = keyboardSplit()
  addPart(p, 'bank', 'Third').keyLow = 45
  const stack = new Session(p)
  stack.update(stack.group[0], 'keyFade', 3)
  a.deepEqual(
    stack.group.map((b) => b.keyFade),
    [3, 0, 0]
  )
  a.equal(stack.group[0].keyHigh, 44)
})

test('A velocity overlap on one stroke preserves the kit and the other stroke', () => {
  const s = new Session(library.get('hold').open().patch)
  const [shell, centre, edge] = s.group
  const before = copy(s.p)
  s.select(s.pad, 'B')
  s.update(edge, 'fade', 7)
  a.equal(s.val(centre, 'velHigh'), 112)
  a.equal(s.val(edge, 'velLow'), 106)
  a.equal(s.val(shell, 'fade'), 0)
  a.equal(s.val(centre, 'fade'), 7)
  a.equal(centre.fade, 0)
  validate(s.p)
  s.undo()
  a.deepEqual(s.p, before)
})
