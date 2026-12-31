'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math, renderNote, library } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { chain } = require('../../src/editor/model/chain.js')
const {
  addPart,
  addPad,
  addSource,
  addMod,
  insert,
  route,
  replace
} = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { copy } = require('../../src/editor/model/patch.js')
const { validate, media } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')
const { limits, oscillators, stackControls, stackTunes } = require('../../src/knf/patch/catalog.js')

function setup(kind = 'osc', n = 5) {
  const p = build('Stack')
  const b = addPart(
    p,
    kind,
    'Choir',
    '',
    { unison: n, width: 0, level: 67 },
    { a: 1, s: 100, r: 300 }
  )
  return { p, b, src: b.sources[0] }
}

test('Unison places centred pairs in cents and alternates their stereo sides', () => {
  const { src } = setup()
  for (let n = 1; n <= limits.unison; ++n) {
    const voices = math.unison({ ...src, unison: n, detune: 22, stereo: 94, scatter: 80 })
    assert.equal(voices.length, n)
    const pitches = voices.map((v) => v.cents).sort((a, b) => a - b)
    for (const [i, v] of pitches.entries()) {
      const cents = n === 1 ? 0 : -22 + (44 * i) / (n - 1)
      assert.ok(Math.abs(v - cents) < 1e-9)
    }
    assert.equal(voices.filter((v) => v.pan === 0).length, n % 2)
    assert.ok(Math.abs(voices.reduce((sum, v) => sum + v.pan, 0)) < 1e-9)
    assert.ok(voices.every((v) => Math.abs(v.phase) <= 0.4))
    if (n >= 4) assert.ok(voices.some((v) => v.cents < 0 && v.pan > 0))
  }
})

test('Member tuning follows the same pairs as the centre appears and disappears', () => {
  const { src } = setup()
  Object.assign(src, { detune: 18, wander: 7, stackTune1: -12, stackTune2: 7.25 })
  for (const unison of [2, 3, 16, 1, 2]) {
    const voices = math.unison({ ...src, unison }, 1.1)
    const plain = math.unison({ ...src, unison, stackTune1: 0, stackTune2: 0 }, 1.1)
    for (const [i, v] of voices.entries()) {
      assert.equal(v.slot, i + (unison % 2 ? 0 : 1))
      assert.equal(v.tune, v.slot === 1 ? -12 : v.slot === 2 ? 7.25 : 0)
      assert.deepEqual({ ...v, tune: 0 }, plain[i])
    }
  }
})

test('Adding a centre on a held note leaves each tuned pair running in phase', () => {
  for (const kind of oscillators) {
    const { p, src } = setup(kind, 2)
    Object.assign(src, { detune: 0, scatter: 0, stereo: 100, stackTune1: -12, stackTune2: 12 })
    const voices = math.unison(src)
    assert.deepEqual(voices.map((v) => v.pan), [1, -1])
    const held = play(p, src)
    const { post } = held(151)
    const set = (value) => post({ type: 'panel', changes: [{ id: src.id, key: 'unison', value }] })
    set(3)
    held(681)
    set(2)
    const pair = held(4096)

    src.unison = 1
    for (const { pan, tune } of voices) {
      const key = pan < 0 ? 'samples' : 'right'
      src.pitch = tune
      const single = play(p, src)(151 + 681 + 4096)
      assert.ok(difference(pair[key].subarray(-2048), single[key].subarray(-2048)) < 1e-6, kind)
    }
  }
})

test('a mix follows each independent voice before stereo width, after weight', () => {
  for (const kind of oscillators) {
    const { p, src } = setup(kind, 3)
    Object.assign(src, { detune: 0, scatter: 0, stereo: 100, stackTune1: 7, stackTune2: -12 })
    const all = play(p, src)(2560)
    src.stackLevel1 = 0
    const two = play(p, src)(2560)
    assert.ok(difference(two.samples, all.samples) < 1e-7, kind)
    assert.ok(difference(two.right, all.right) > 0.01, kind)
    src.stackLevel1 = 50
    const half = play(p, src)(2560)
    const midpoint = all.right.map((x, i) => (x + two.right[i]) / 2)
    assert.ok(difference(half.right, midpoint) < 1e-6, kind)

    Object.assign(src, { stackLean0: -100, stackLean1: -100 })
    const left = play(p, src)(2560)
    assert.ok(difference(left.samples, left.right) > 0.01, kind)
    assert.ok(
      left.right.every((x) => Math.abs(x) < 1e-7),
      kind
    )
    src.stereo = 0
    const mono = play(p, src)(2560)
    assert.deepEqual(mono.samples, mono.right, kind)
    assert.ok(
      difference(
        mono.samples,
        left.samples.map((x) => x / 2)
      ) < 1e-6,
      kind
    )
  }
})

test('a horizontal drag reaches any position within the stereo spread', () => {
  const { src } = setup()
  src.stereo = 100
  for (const n of [2, 3, 5, 16]) {
    src.unison = n
    for (const [i, voice] of math.unison(src).entries()) {
      for (const pan of [-1, -0.47, 0, voice.pan, 0.68, 1]) {
        const lean = math.unisonLean(voice.pan, pan)
        if (pan === voice.pan) assert.equal(lean, 0)
        const mix = { ...src, ['stackLean' + voice.slot]: lean, stereo: 65 }
        assert.ok(Math.abs(math.unison(mix)[i].pan - pan * 0.65) < 1e-12)
      }
    }
  }
})

test('the root can leave and return without changing a single oscillator', () => {
  const { p, src } = setup('table', 1)
  const one = play(p, src)(2048)
  Object.assign(src, { stackLevel0: 0, stackLean0: -100 })
  assert.deepEqual(play(p, src)(2048).samples, one.samples)
  src.unison = 3
  const voices = math.unison(src)
  assert.equal(voices[0].weight, 0)
  const live = play(p, src)
  live(300).post({ type: 'panel', changes: [{ id: src.id, key: 'unison', value: 1 }] })
  const held = live(1748)
  assert.ok(difference(held.samples.subarray(-1024), one.samples.subarray(-1024)) < 1e-6)
  assert.deepEqual(held.samples.subarray(-1024), held.right.subarray(-1024))
})

test('level and lean move with a held key, including voices that started silent', () => {
  for (const kind of oscillators) {
    const { p, src } = setup(kind, 3)
    Object.assign(src, { stackLean0: 100, stackLevel1: 31, stackTune1: -5, stackTune2: 12 })
    const reference = play(p, src)
    const expected = reference(4195)
    Object.assign(src, { stackLean0: -90, stackLevel1: 0 })
    const changed = play(p, src)
    changed(1025).post({
      type: 'panel',
      changes: [
        { id: src.id, key: 'stackLevel1', value: 31 },
        { id: src.id, key: 'stackLean0', value: 100 }
      ]
    })
    const actual = changed(3170)
    for (const key of ['samples', 'right'])
      assert.ok(difference(actual[key].subarray(-1800), expected[key].subarray(-1800)) < 1e-6, kind)
  }
})

test('An assignment to the last table member retunes just that speaker', () => {
  const { p, src } = setup('table', 16)
  Object.assign(src, { detune: 0, scatter: 0, weight: 100, stereo: 100 })
  const root = play(p, src)(4096)
  const offset = addMod(p, 'macro', 'Offset', { value: 100 })
  route(p, offset, src, 'stackTune16', 7.25)
  const moved = play(p, src)(4096)
  assert.ok(difference(root.right, moved.right) > 0.001)
  assert.ok(difference(root.samples, moved.samples) < 1e-6)

  offset.value = 0
  src.stackTune16 = 7.25
  assert.deepEqual(play(p, src)(4096).right, moved.right)
})

test('A silent member keeps its played phase and follows every held key before weighting', () => {
  for (const kind of oscillators) {
    const { p, src } = setup(kind)
    Object.assign(src, { width: 40, detune: 0, scatter: 0, weight: -100, stackTune4: 12 })
    const reference = copy(p)
    Object.assign(reference.parts[0].sources[0], { unison: 1, pitch: 12 })

    const hear = play(p, src)
    const whole = play(p, src)
    const octave = play(reference, src)
    const sends = [hear, whole, octave].map((run) => run(1471).post)
    sends[0]({ type: 'listen', id: src.id, band: 'member', index: 4 })
    for (const send of sends) send({ type: 'on', key: 57, id: 'second', v: 67 })
    const heard = hear(2807)
    assert.deepEqual(heard.samples, octave(2807).samples)
    assert.deepEqual(heard.samples, heard.right)
    assert.ok(difference(heard.samples, whole(2807).samples) > 0.01)

    // removing the selected pair returns to the live stack, never a stale tap.
    for (const send of sends.slice(0, 2))
      send({ type: 'panel', changes: [{ id: src.id, key: 'unison', value: 2 }] })
    assert.deepEqual(hear(823).samples, whole(823).samples)
  }
})

test('An oscillator can play and display a different wave on each side of its stack', () => {
  const { p, src } = setup('osc', 2)
  Object.assign(src, {
    shape: 2,
    skew: 50,
    waveSpan: 1,
    warpSpan: 35,
    charge: 62,
    stereo: 100,
    detune: 0,
    scatter: 0
  })
  const pair = math.stackWaves(src).map((v) => ({ ...v, samples: v.samples.slice() }))
  assert.deepEqual(
    pair.map((v) => [v.slot, v.wave, v.warp]),
    [
      [1, 1, 15],
      [2, 3, 85]
    ]
  )

  const { samples, right } = play(p, src)(2047)
  assert.ok(difference(samples, right) > 0.01)
  for (const voice of pair) {
    const solo = play(p, src, 'member', voice.slot)(2047)
    assert.ok(difference(solo.samples, voice.slot === 1 ? right : samples) < 1e-6)

    const single = { ...src, unison: 1, shape: voice.wave, skew: voice.warp, phase: 0 }
    const key = 69 + 12 * Math.log2(48000 / voice.samples.length / 440)
    const cycle = math.waveform({ tone: single, rate: 48000, key, periods: 1 })
    assert.deepEqual(voice.samples, cycle.samples.subarray(0, voice.samples.length))
  }

  const flipped = math.stackWaves({ ...src, unison: 3, waveSpan: -1, warpSpan: -35 })
  assert.deepEqual(
    flipped.map((v) => [v.slot, v.wave, v.warp]),
    [
      [0, 2, 50],
      [1, 3, 85],
      [2, 1, 15]
    ]
  )
})

test('Switching members hears the same spread as the two hard-panned table voices', () => {
  const { p, src } = setup('table', 2)
  Object.assign(src, { width: 37, seek: 50, spreadX: 87, detune: 0, scatter: 0, stereo: 100 })
  const pair = play(p, src)
  const hear = play(p, src, 'member', 1)
  const a = hear(3457)
  const { samples, right } = pair(3457)
  assert.ok(difference(samples, right) > 0.01)
  assert.ok(difference(a.samples, right) < 1e-6)

  a.post({ type: 'listen', id: src.id, band: 'member', index: 2 })
  const next = hear(1024).samples
  assert.ok(Math.abs(next[0] - a.samples.at(-1)) < 0.001)
  assert.ok(difference(next.subarray(96), pair(1024).samples.subarray(96)) < 1e-6)
})

const clockTick = (x) => (Math.round(x * 65536) & 65535) / 65536

test('Launch phases follow the played stack, excluding the hidden centre of even pairs', () => {
  const { p, b } = setup('osc', 1)
  for (const kind of oscillators) {
    addSource(p, b, kind, { unison: 7, scatter: 61, phase: 93 })
  }
  addSource(p, b, 'osc', { unison: limits.unison, scatter: 98, phase: 12 })
  const { launch, starts } = play(p)(127).info()
  for (const src of b.sources) {
    const phases = launch[src.id]
    assert.equal(phases.length, src.unison)
    assert.equal(starts[src.id].length, phases.length)
    for (const [i, voice] of math.unison(src).entries()) {
      assert.deepEqual(starts[src.id][i], { main: 0, side: clockTick(0.13), sub: 0 })
      const delta = phases[i] - voice.phase - src.phase / 100
      assert.ok(Math.abs(delta - Math.round(delta)) <= 1 / 512)
    }
  }
})

test('Free clocks coast at the pitch of each member before the next attack', () => {
  const { p, src } = setup('osc', 4)
  Object.assign(src, { restart: 3, subTurns: 3, detune: 28, width: 75, scatter: 80, phase: 23 })
  const render = play(p)
  const { post } = render(239)
  post({ type: 'off', id: 'hit', cut: true })
  render(12000)
  post({ type: 'on', id: 'next', key: 48, v: 100 })
  const { starts, launch } = render(17).info()
  for (const [i, voice] of math.unison(src).entries()) {
    const hz = 440 * 2 ** ((48 - 69 + voice.cents / 100) / 12)
    const cycles = ((239 + 12000) * hz) / 48000
    assert.deepEqual(starts[src.id][i], {
      main: clockTick(cycles),
      side: clockTick(0.13 + cycles * (1 + (0.0148 * src.width) / 100)),
      sub: clockTick(cycles / src.subTurns)
    })
    const delta = launch[src.id][i] - cycles - voice.phase - src.phase / 100
    assert.ok(Math.abs(delta - Math.round(delta)) <= 1 / 512)
  }
})

test('The newest sounding attack keeps its own launch until the note ends', () => {
  const { p, src } = setup()
  src.restart = 1
  const render = play(p)
  const { info, post } = render(17)
  const first = info()
  post({ type: 'panel', changes: [{ id: src.id, key: 'unison', value: 6 }] })
  const held = render(511).info()
  assert.deepEqual(held.launch, first.launch)
  assert.deepEqual(held.starts, first.starts)

  post({ type: 'on', key: 62, v: 102, id: 'next' })
  const second = render(5).info()
  assert.equal(second.launch[src.id].length, 6)
  assert.equal(second.starts[src.id].length, 6)
  post({ type: 'off', id: 'next', cut: true })
  const previous = render(1024).info()
  assert.deepEqual(previous.launch, first.launch)
  assert.deepEqual(previous.starts, first.starts)
  post({ type: 'off', id: 'hit', cut: true })
  const silent = render(1024).info()
  assert.deepEqual(silent.launch, {})
  assert.deepEqual(silent.starts, {})
})

test('A drag on an inner pair changes spacing without moving the edges, pan or phase', () => {
  for (const n of [4, 5, 12, 16]) {
    const { src } = setup('osc', n)
    Object.assign(src, { detune: 28, stereo: 100 })
    const linear = math.unison(src)
    for (const spacing of [-100, -33, 0, 57, 100]) {
      const result = math.unison({ ...src, spacing })
      for (const [i, v] of result.entries()) {
        assert.equal(v.phase, linear[i].phase)
        assert.equal(v.pan, linear[i].pan)
        if (!v.pan || Math.abs(v.pan) === 1) {
          assert.equal(v.cents, linear[i].cents)
        } else {
          const drag = math.unisonSpacing(Math.abs(v.pan), Math.abs(v.cents) / src.detune)
          assert.ok(Math.abs(drag - spacing) < 1e-9)
        }
      }
    }
  }
})

test('Weight selects the centre or nearest pair and leaves tuning and pan alone', () => {
  const { src } = setup()
  for (let n = 1; n <= limits.unison; n++) {
    const stack = (weight) => math.unison({ ...src, unison: n, weight })
    const even = stack(0)
    assert.ok(even.every((voice) => voice.weight === 1))
    for (const amount of [-100, -40, 53, 100]) {
      const voices = stack(amount)
      for (const [i, voice] of voices.entries()) {
        const { weight, ...placement } = voice
        assert.deepEqual({ ...placement, weight: 1 }, even[i])
        assert.ok(weight >= 0 && weight <= 1)
      }
      if (Math.abs(amount) === 100) {
        const heard = voices.filter((v) => v.weight)
        const expected = amount < 0 ? voices.slice(0, n % 2 ? 1 : 2) : voices.slice(-2)
        assert.deepEqual(heard, expected)
      }
    }
  }
})

test('a held stack returns in phase after both inner and outer voices have been silent', () => {
  const tail = (a, b) => difference(a.subarray(-1024), b.subarray(-1024))
  for (const kind of oscillators) {
    const { p, src } = setup(kind, 7)
    const edge = addMod(p, 'macro', 'Edge', { value: 0 })
    route(p, edge, src, 'weight', 100)
    const reference = play(p, src)
    src.weight = 100
    const sides = play(p, src)
    src.weight = 0

    const held = play(p, src)
    const { post } = held(1537)
    const set = (m, key, value) => post({ type: 'panel', changes: [{ id: m.id, key, value }] })
    set(src, 'weight', -100)
    const inner = held(4096)
    assert.equal(tail(inner.samples, inner.right), 0)

    set(src, 'weight', 0)
    set(edge, 'value', 100)
    const outer = held(3271)
    sides(1537 + 4096)
    const isolated = sides(3271)
    assert.ok(tail(outer.samples, isolated.samples) < 1e-6, kind)
    assert.ok(tail(outer.samples, outer.right) > 1e-4, kind)

    set(edge, 'value', 0)
    reference(1537 + 4096 + 3271)
    const normal = reference(8192)
    const back = held(8192)
    for (const ch of ['samples', 'right']) assert.ok(tail(back[ch], normal[ch]) < 1e-6, kind)
  }
})

test('Wander is independent on each voice, repeatable and immune to host block boundaries', () => {
  for (const kind of oscillators) {
    for (const n of [1, 16]) {
      const { p, src } = setup(kind, n)
      Object.assign(src, { stackTune1: -12, stackTune16: 7.25 })
      const reference = play(p)(9600)
      Object.assign(src, { wander: 7, wanderRate: 1.35, spacing: -64 })
      const drift = play(p)(9600)
      const clock = drift.info().cursor[src.id]
      assert.ok(Number.isFinite(clock))
      const base = math.unison(src)
      const voices = math.unison(src, clock)
      const offsets = voices.map((v, i) => v.cents - base[i].cents)
      assert.ok(offsets.every((v) => Math.abs(v) <= 7))
      assert.equal(new Set(offsets).size, n)
      assert.ok(difference(drift.samples, reference.samples) > 0.001)
      const render = play(p)
      let at = 0
      for (const frames of [1, 63, 89, 2303, 7144]) {
        const next = render(frames)
        for (const ch of ['samples', 'right']) {
          const error = difference(next[ch], drift[ch].subarray(at, at + frames))
          assert.ok(error < 1e-6, kind + ' ×' + n + ' · ' + error)
        }
        at += frames
      }
    }
  }
})

test('All oscillator models keep the centre while opening into stereo, including isolated bands', () => {
  for (const kind of oscillators) {
    const { p, b, src } = setup(kind)
    if (kind === 'wave') {
      for (const frame of src.frames) frame[11] = 0.8
    }
    const wide = play(p)()
    assert.ok(difference(wide.samples, wide.right) > 0.005, kind)
    const solo = play(p)
    const lead = solo(800)
    lead.post({ type: 'solo', id: b.id })
    const listen = solo(3400)
    assert.deepEqual(listen.samples, wide.samples.subarray(800, 4200))
    assert.deepEqual(listen.right, wide.right.subarray(800, 4200))
    for (const band of kind === 'wave' ? ['', 'band'] : ['']) {
      const probe = play(p, src, band)()
      assert.ok(difference(probe.samples, probe.right) > 0.004, kind + band)
    }
    src.stereo = 0
    const mono = play(p)()
    assert.deepEqual(mono.samples, mono.right)
    assert.ok(difference(wide.samples, mono.samples) > 0.001)
    src.stereo = 100
    b.amp.pan = -100
    const left = play(p)()
    assert.ok(left.right.every((x) => x === 0))
    src.stereo = 0
    assert.ok(difference(left.samples, play(p)().samples) < 1e-6)
  }
})

test('Pan places one source before the effects and leaves its neighbours in place', () => {
  for (const kind of oscillators) {
    const { p, b, src } = setup(kind)
    src.pan = -100
    const alone = play(p)()
    assert.ok(alone.right.every((x) => x === 0))
    src.stereo = 0
    assert.ok(difference(alone.samples, play(p)().samples) < 1e-6)
    const next = addSource(p, b, 'osc', { pan: 100, ratio: 2, level: 43 })
    const both = play(p)()
    assert.ok(difference(alone.samples, both.samples) < 1e-6)
    src.on = 0
    const other = play(p)()
    assert.deepEqual(other.right, both.right)
    assert.ok(other.samples.every((x) => x === 0))
    assert.ok(other.right.some((x) => Math.abs(x) > 0.01))
    delete next.pan
    const reopened = media.open(p).patch
    assert.equal(reopened.parts[0].sources.find((s) => s.id === next.id).pan, 0)
  }
})

test('Position and width of a silent operator never change the sound it drives', () => {
  for (const link of [0, 1, 2, 3]) {
    const { p, b, src } = setup('osc', 1)
    const op = addSource(p, b, 'osc', { unison: 4, ratio: 2.3, stereo: 0, level: 0 }, src, {
      depth: 85,
      link
    })
    const a = play(p)()
    op.stereo = 100
    op.pan = -100
    const wide = play(p)()
    assert.deepEqual(wide.samples, a.samples)
    assert.deepEqual(wide.right, a.right)
    if (link === 2) {
      op.unison = 1
      assert.deepEqual(play(p)().samples, a.samples)
    }
  }
})

test('Splitting a ringing stereo insert keeps both channel histories. Pan and solo follow the part', () => {
  const { p, b } = setup()
  const body = insert(p, b, 'body', { mix: 100, decay: 520 })
  const reference = play(copy(p)),
    edited = play(p)
  reference(3441)
  const { post } = edited(3441)
  const stage = chain.split(p, body)
  insert(p, chain.addPath(p, stage), 'ladder')
  post({ type: 'program', patch: p })
  const next = edited(5801),
    original = reference(5801)
  assert.ok(difference(original.samples, original.right) > 0.0001)
  assert.deepEqual(next.samples, original.samples)
  assert.deepEqual(next.right, original.right)
})

test('A held note can gain a second filter channel without a reset or stale state', () => {
  const { p, b, src } = setup('osc', 1)
  Object.assign(src, { detune: 0, scatter: 0 })
  insert(p, b, 'ladder', { q: 69 })
  const render = play(p)
  const { post } = render(2541)
  const change = (key, value) =>
    post({ type: 'panel', changes: [{ id: src.id, key, value, scope: '' }] })
  change('unison', 4)
  const unison = render(2440)
  assert.ok(difference(unison.samples, unison.right) < 1e-6)
  change('detune', 14)
  const spread = render(5001)
  assert.ok(difference(spread.samples, spread.right) > 0.0002)
  change('unison', 1)
  render(1500)
  const single = render(2210)
  assert.ok(difference(single.samples, single.right) < 1e-6)
})

test('A local stack and its assignments travel with a drum stroke and through engine changes', () => {
  const p = build('Pairs', 'Drum')
  const d = addPad(p, 'Snare', 43)
  const b = addPart(p, 'table', 'Wires', d.id)
  const src = b.sources[0]
  const size = addMod(p, 'macro', 'Size', { value: 100 })
  route(p, size, src, 'detune', 9)
  const s = new Session(p)
  s.select(d.id, 'B')
  s.update(src, 'unison', 16)
  s.update(src, 'stereo', 91)
  const take = (patch, alt) => renderNote(patch, { frames: 8900, keys: [43], pad: d.id, alt })
  const start = take(s.p, false)
  const other = take(s.p, true)
  assert.notDeepEqual(start, other)
  s.update(src, 'stackTune16', -5.75)
  assert.deepEqual(start, take(s.p, false))
  assert.notDeepEqual(other, take(s.p, true))
  replace(s.p, s.byId.get(src.id), 'wave')
  const opened = media.open(validate(s.p)).patch
  assert.equal(opened.local[d.id + 'B'][src.id + '.unison'], 16)
  assert.equal(opened.local[d.id + 'B'][src.id + '.stereo'], 91)
  assert.equal(opened.local[d.id + 'B'][src.id + '.stackTune16'], -5.75)
  assert.equal(opened.links[0].key, 'detune')
})

test('Patches saved before unison receive the defaults without a change in sound', () => {
  const p = library.get('sateen').open().patch
  const saved = copy(p)
  const src = saved.parts[0].sources[0]
  for (const key of [...Object.keys(stackControls), ...stackTunes]) delete src[key]
  const opened = media.open(saved).patch
  assert.deepEqual(opened, p)
})
