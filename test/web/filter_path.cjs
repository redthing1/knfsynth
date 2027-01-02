'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math, library } = require('./setup.cjs')
const { limits, meshLines, splitInputs } = require('../../src/knf/patch/catalog.js')
const { filterPath, responseOf } = require('../../src/editor/model/filter_path.js')
const {
  frequencyAt,
  stepPeak,
  strongestPeak,
  pitchOffset,
  pitchAt,
  SpectrumHistory
} = require('../../src/editor/model/spectrum.js')
const { plotHandles } = require('../../src/editor/modules/handles.js')
const { moveRing } = require('../../src/editor/modules/filter/teeth.js')
const { combPoints } = require('../../src/editor/modules/filter/comb.js')
const { meshTrial, pickupChange } = require('../../src/editor/modules/filter/mesh_compare.js')
const { meshPoints } = require('../../src/editor/modules/filter/mesh.js')
const { editor } = require('../../src/editor/workspace/context.js')
const { filterDrag, response, responseHeight } = require('../../src/editor/modules/filter/curve.js')
const { build } = require('../../src/editor/model/create.js')
const { Session } = require('../../src/editor/model/session.js')
const { addPart } = require('../../src/editor/model/compose.js')
const { chain, insert } = require('../../src/editor/model/chain.js')
const { measure } = require('./support/response.cjs')
const { difference, play } = require('./support/stereo.cjs')

test('peak stepping follows the heard trace, skips side lobes and stops at the ends', () => {
  const input = [0, 0.5, 0, 0.0008, 0, 0.1, 0]
  const output = [0, 0.5, 0, 0.2, 0, 0, 0]
  const frame = { input, output }
  const low = frequencyAt(1 / 6),
    high = frequencyAt(5 / 6)
  assert.equal(stepPeak(frame, low, 1, true), high)
  assert.equal(stepPeak(frame, low, 1), frequencyAt(0.5))
  assert.equal(stepPeak(frame, high, -1, true), low)
  assert.equal(stepPeak(frame, high, 1, true), high)
  assert.equal(stepPeak({ output: [0, 0.00001, 0] }, 20, 1), 20)
  assert.equal(stepPeak(null, 300, -1), 300)
})

test('stepping lands at the measured frequency rather than the display centre', () => {
  const data = {
    input: [0, 0.2, 0, 0.6, 0],
    inputHz: [0, 111, 0, 3210, 0],
    output: [0, 0, 0.5, 0, 0],
    outputHz: [0, 0, 688, 0, 0]
  }
  assert.equal(strongestPeak(data), 688)
  assert.equal(strongestPeak(data, true), 3210)
  assert.equal(stepPeak(data, 20, 1, true), 111)
  assert.equal(stepPeak(data, 111, 1, true), 3210)
  assert.equal(stepPeak(data, 3210, -1), 688)
})

test('a frozen frequency sets the sounding cutoff, preserving tracking and modulation', () => {
  const p = build('Tracked')
  const edge = insert(p, addPart(p), 'edge', { key: 100, cut: 550 })
  const s = new Session(p)
  const cut = s.param(edge, 'cut')
  const held = pitchOffset(cut, 48, (key) => (key === 'cut' ? 1100 : edge[key]))
  const next = pitchAt(cut, 165, held)
  assert.equal(next, 165)
  assert.equal(math.filterPitches({ ...edge, cut: next * 2 }, 48).cutoff, 165)
  assert.equal(
    pitchAt(
      cut,
      165,
      pitchOffset(cut, 48, (key) => edge[key])
    ),
    330
  )
  assert.equal(pitchAt(cut, 165), 165)
  assert.equal(
    pitchAt(
      cut,
      15000,
      pitchOffset(cut, 48, (key) => edge[key])
    ),
    undefined
  )
})

test('grabbing the played corner preserves resonance and placing it respects tracking', () => {
  const p = build('Tracked')
  const m = insert(p, addPart(p), 'edge', { key: 100, cut: 1100, q: 65 })
  const s = new Session(p)
  const cut = s.param(m, 'cut')
  const q = s.param(m, 'q')
  const { corner } = response(m, 48, 48000, cut)
  assert.equal(corner.x, cut.fraction(550))

  const { scale } = pitchOffset(cut, 48, (key) => m[key])
  const grab = (point) =>
    filterDrag({ m, cut, q, corner, scale }, { w: 320, h: 100, ev: {}, ...point })
  const move = (dx) => ({ travel: () => ({ dx, dy: 0, stepX: dx, stepY: 0 }) })
  const previous = editor.current
  editor.current = { s }
  try {
    const slide = grab(corner)
    slide(move(0))
    assert.equal(cut.value, 1100)
    slide(move(cut.fraction(2200) - cut.fraction(1100)))
    assert.ok(Math.abs(cut.value - 2200) < 1e-6)
    assert.equal(q.value, 65)
    grab({ x: cut.fraction(165), y: 0.5 })(move(0))
    assert.ok(Math.abs(cut.value - 330) < 1e-6)
    assert.equal(q.value, 50)
  } finally {
    editor.current = previous
  }
})

test('steering a line of Mesh from a measured peak leaves the others alone', () => {
  const p = build('Lines')
  const mesh = insert(p, addPart(p), 'mesh', { key: 100, tune: 220, ratioB: 1.5 })
  const s = new Session(p)
  const b = s.param(mesh, 'ratioB')
  const heard = pitchOffset(b, 48, (k) => (k === 'ratioB' ? 2 : mesh[k]))
  const before = math.filterPitches(mesh, 48)
  b.set(pitchAt(b, 275, heard))
  assert.equal(mesh.ratioB, 2)
  const moved = math.filterPitches({ ...mesh, ratioB: mesh.ratioB + 0.5 }, 48)
  assert.ok(Math.abs(moved.lines[1] - 275) < 0.001)
  for (const i of [0, 2, 3]) assert.equal(moved.lines[i], before.lines[i])
  assert.equal(pitchAt(b, 20, heard), undefined)
  assert.equal(pitchAt(b, 660), 3)
  s.param(mesh, 'tune').set(110)
  assert.equal(pitchAt(b, 275, heard), 4.5)
})

test('spectrum history follows audio time and keeps a short strike through silence', () => {
  const history = new SpectrumHistory()
  const hit = { input: [0.8], output: [0.1] }
  const ring = { input: [0], output: [0.6] }
  const quiet = { input: [0], output: [0.00001] }
  assert.equal(history.append(0, quiet), false)
  assert.equal(history.append(1, hit), true)
  assert.equal(history.append(1, ring), false)
  history.append(1.05, ring)
  history.append(1.2, ring)
  assert.ok(Math.abs(history.position(1) - 0.25) < 1e-8)
  assert.equal(history.at(0.55), 1)
  assert.equal(history.at(0.7), 2)
  assert.equal(history.pauseIndex, 2)

  history.append(1.21, quiet)
  history.append(2)
  assert.equal(history.length, 3)
  assert.equal(history.select(history.pauseIndex).data, hit)
  assert.equal(history.append(2.01, ring), false)
  history.select(-1)
  history.append(2.02, ring)
  assert.equal(history.length, 1)
  assert.equal(history.select(0).data, ring)
})

test('a running spectrum trims old frames and restarts with the audio clock', () => {
  const history = new SpectrumHistory()
  const signal = { input: [1], output: [1] }
  for (let i = 0; i <= 300; i++) history.append(i / 30, signal)
  assert.ok(history.span <= 2 && history.span > 1.9)
  assert.equal(history.at(-1), 0)
  assert.equal(history.at(2), history.length - 1)
  history.append(0, signal)
  assert.equal(history.length, 1)
  assert.equal(history.at(0.5), 0)
})

test('overlapping filter numbers stay independently reachable through a crossing', () => {
  let dragging = false
  const plot = {
    clientWidth: 310,
    clientHeight: 130,
    trace: () => () => {},
    hasAttribute: () => dragging
  }
  const controls = Array.from({ length: limits.chain }, () => ({
    cut: { fraction: () => 0.98 },
    q: { fraction: () => 0.5 },
    handle(x, y) {
      this.point = { x, y, w: plot.clientWidth, h: plot.clientHeight }
    }
  }))
  const [a, b] = controls
  const handles = plotHandles(plot, controls)
  handles.position()
  for (const c of controls) assert.equal(handles.closest(a, c.point), c)

  const start = b.point
  assert.equal(start.x, a.point.x)
  assert.ok(Math.abs(start.y - a.point.y) * start.h >= 16)

  dragging = true
  b.q.fraction = () => 0.52
  handles.position()
  assert.ok(Math.abs(b.point.y - start.y + 0.02 * 0.82) < 1e-9)
  dragging = false
  handles.position()
  assert.equal(b.point.y, start.y)

  b.cut.fraction = () => 0.2
  handles.position()
  assert.equal(b.point.x, 0.2)
  assert.equal(b.point.y, 0.91 - 0.82 * 0.52)
  assert.equal(a.point.x, 0.98)

  // the edges still accept a pointer when several controls land on a limit.
  a.cut.fraction = () => 0
  b.cut.fraction = () => 1
  handles.position()
  assert.ok(a.point.x * plot.clientWidth >= 5)
  assert.ok((1 - b.point.x) * plot.clientWidth >= 5)
  assert.equal(handles.closest(a, b.point), b)
})

test('stacked resonances above +22 dB retain distinct heights on the same scale', () => {
  assert.equal(responseHeight(1), 0.4)
  let previous = responseHeight(4)
  for (const level of [10, 20, 40, 100, 1e6]) {
    const y = responseHeight(level)
    assert.ok(y > 0 && y < previous)
    previous = y
  }
})

function verify(stages, frequencies) {
  const expected = responseOf(
    stages,
    frequencies.length,
    (m, k) => m[k],
    (m) => math.filterStage(m, frequencies, 60, 48000),
    () => math.filterReference(frequencies, 48000)
  )
  for (const [i, f] of frequencies.entries()) {
    const point = expected.subarray(i * 2, i * 2 + 2)
    const result = measure(stages, f, 0.00001, 48000, point)
    assert.ok(result.error < 0.00005, f + ' Hz ' + JSON.stringify(result))
  }
}

test('Input balance weights both paths in the combined response', () => {
  const p = build('Balance')
  const type = splitInputs.findIndex((mode) => mode.id === 'balance')
  const split = insert(p, addPart(p), 'parallel', { type, balance: 71 })
  const low = insert(p, split.lanes[0], 'filter', { cut: 330 })
  const path = filterPath(p, low)
  assert.deepEqual(path.stages, [split])
  verify(path.stages, [120, 1260, 7800])
})

test('The response includes the crossover and the unprocessed complement at a band split', () => {
  const p = build('Bands')
  const b = addPart(p)
  const stage = insert(p, b, 'parallel', { type: 1, cut: 750, mix: 72 })
  const [low, high] = stage.lanes
  low.level = 58
  insert(p, high, 'eq', { freq2: 1800, gain2: 6.5 })
  verify([stage], [150, 750, 1500, 3600, 12000])
  low.input = 2
  high.input = 1
  high.invert = 1
  verify([stage], [150, 750, 1500, 3600, 12000])
})

test('Stripes and Gaps pass alternate phase crossings and rejoin at the dry level', () => {
  const p = build('Stripes')
  const b = addPart(p)
  const m = insert(p, b, 'parallel', { type: 5, cut: 890, notches: 4, spread: 3 })
  const turns = math.phaserGrid(m)
  const { curve } = math.filterStage(m, turns, 60, 48000)
  assert.equal(turns.length, 7)
  for (const [i, f] of turns.entries()) {
    const level = Math.hypot(curve[2 * i], curve[2 * i + 1])
    assert.ok(Math.abs(level - (1 - (i % 2))) < 0.00001, f + ' Hz')
  }
  verify([m], turns)
  m.lanes[1].level = 0
  verify([m], [...turns, 217, 379, 2437])
  m.lanes[0].input = 2
  m.mix = 73
  verify([m], [216, 890, 1604, 2100])
})

test('Picked harmonics sit at unity and match their branch response between notes', () => {
  const p = build('Harmonics')
  const b = addPart(p)
  const m = insert(p, b, 'parallel', { type: 6, teeth: 0x8005, tune: 300, q: 53 })
  const { cutoff } = math.filterPitches(m, 72, 48000)
  assert.equal(cutoff, 600)
  const { curve } = math.filterStage(m, [600, 1800, 9600], 72, 48000)
  assert.deepEqual(Array.from(curve), [1, 0, 1, 0, 1, 0])

  m.lanes[1].level = 0
  verify([m], [300, 319, 555, 900, 2170, 4800])
  m.lanes[1].level = 85
  insert(p, m.lanes[1], 'eq', { freq2: 700, gain2: -7 })
  verify([m], [283, 600, 900, 2410])
})

test('The two edges in Pincer combine in series or cancel at a parallel join', () => {
  const { patch, other } = library.get('pincer').open()
  const [first, second] = patch.parts[0].fx
  const series = filterPath(patch, second)
  assert.deepEqual(series.stages, [first, second])
  verify(series.stages, [104, 184, 1800, 5412, 7888])

  const [stage] = other.parts[0].fx
  const path = filterPath(other, stage.lanes[1].fx[0])
  assert.deepEqual(path.splits, [stage])
  assert.equal(path.filters.length, 2)
  verify(path.stages, [104, 184, 1800, 5412, 7708])
})

test('A flat wet Phaser cancels the dry branch at every odd half turn', () => {
  const p = build('Cancel')
  const split = insert(p, addPart(p), 'parallel')
  const m = insert(p, split.lanes[0], 'phaser', { notches: 5, q: 65, mix: 100 })
  const path = filterPath(p, m)
  assert.deepEqual(path.stages, [split])
  const turns = math.phaserGrid(m)
  assert.equal(turns.length, 9)
  const { curve, delay } = math.phaserCurve(m, turns)
  for (const [i, ms] of delay.entries()) {
    assert.ok(ms > 0)
    assert.ok(Math.abs(curve[2 * i] - (i % 2 ? 1 : -1)) < 0.00001)
  }
  verify(path.stages, [396, 800, 930, 2300])
  for (const i of [0, 2, 4, 6, 8]) {
    const notch = measure(path.stages, turns[i], 0.00001, 48000, [0, 0])
    assert.ok(notch.db < -90, JSON.stringify(notch))
  }
})

test('Comb keeps its pitch when moving the tap and its phase at a parallel join', () => {
  const p = build('Comb')
  const split = insert(p, addPart(p), 'parallel')
  const m = insert(p, split.lanes[1], 'comb', { tune: 375, feedback: -71, damp: 51, ratio: 1 })
  const path = filterPath(p, m)
  assert.deepEqual(path.fields, [m.id + '.tune'])
  const tuning = math.filterPitches(m, 72)
  assert.equal(tuning.ring, 375)
  assert.equal(tuning.second, 750)
  m.ratio = 3
  assert.deepEqual(math.filterPitches(m, 72), { ...tuning, second: 2250 })
  verify(path.stages, [187.5, 375, 562.5, 711, 1125, 5467])
})

test('Comb stretches the return above the played pitch and leaves the tap in place', () => {
  const p = build('String')
  const m = insert(p, addPart(p), 'comb', {
    tune: 250,
    feedback: 67,
    damp: 0,
    tap: 0,
    stretch: 100,
    ratio: 3
  })
  const rate = 48000
  for (const sign of [1, -1]) {
    m.feedback = 67 * sign
    const key = 72
    const tuning = math.filterPitches(m, key, rate)
    const root = sign > 0 ? 500 : 250
    const upper = combPoints(tuning, m, rate, key).filter((pt) => pt.order)
    assert.equal(tuning.ring, root)
    assert.equal(upper.length, 4)
    assert.equal(upper[0].order, sign > 0 ? 2 : 3)
    const hz = [root, ...upper.map((pt) => pt.cutoff)]
    const { curve } = math.filterStage(m, hz, key, rate)
    for (const [i, pt] of upper.entries()) {
      assert.ok(pt.cutoff > root * pt.order)
      assert.ok(Math.abs(curve[2 * i + 3]) < 0.0001)
    }
    const tap = math.combGrid(m, key, rate, true)
    assert.equal(tap[1], 750)
    assert.equal(tap[2], 1500)
    verify([m], [root / 2, hz[1] / 2, 891, 3371])
  }
})

test('dragging the first tooth tunes the played ring across both loop polarities', () => {
  const p = build('Ring')
  for (const feedback of [-95, 95]) {
    const m = insert(p, addPart(p), 'comb', { tune: 519, feedback, key: 75 })
    const key = 67
    const { ring } = math.filterPitches(m, key)
    assert.equal(moveRing(m.tune, ring, 0, false), 519)
    const moved = moveRing(m.tune, ring, 0.25, false)
    const note = 69 + Math.round(12 * Math.log2(ring / 440)) + 3
    const heard = math.filterPitches({ ...m, tune: moved }, key)
    assert.ok(Math.abs(heard.ring - math.hz(note)) < 0.001)
    const fine = moveRing(m.tune, ring, 0.003, true)
    assert.ok(
      Math.abs(math.filterPitches({ ...m, tune: fine }, key).ring - ring * 2 ** 0.003) < 0.001
    )
  }
})

test('Comb accepts a time on either side of zero and can keep it across keys', () => {
  const p = build('Mallet')
  const m = insert(p, addPart(p), 'comb', { feedback: -90, damp: 36 })
  const session = new Session(p)
  const feedback = session.param(m, 'feedback')
  const value = feedback.parse('450 ms')
  assert.ok(value < 0)
  m.feedback = value
  const decay = (key) => math.filterPitches(m, key).decay
  assert.ok(Math.abs(decay(60) - 450) < 0.001)
  assert.ok(Math.abs(decay(72) - 225) < 0.001)
  m.even = 1
  assert.ok(Math.abs(decay(36) - 450) < 0.001)
  assert.ok(Math.abs(decay(84) - 450) < 0.001)
  assert.equal(session.param(m, 'ratio').parse('3:2'), 1.5)
})

test('Mesh plots the coupled peaks between open pitches, including when transposed', () => {
  const p = build('Metal')
  const m = insert(p, addPart(p), 'mesh', { tune: 240, decay: 900, coupling: 65 })
  const key = 67,
    rate = 48000
  const tuning = math.filterPitches(m, key, rate)
  const samples = meshPoints(tuning, m, rate, key).map((p) => p.cutoff)
  function peaks(grid) {
    const { curve } = math.filterStage(m, grid, key, rate)
    return grid.map((hz, i) => [hz, Math.hypot(curve[2 * i], curve[2 * i + 1])])
  }
  const plotted = peaks(samples)
  const sweep = peaks(Array.from({ length: 14001 }, (_, i) => 200 + i / 10))
  const loud = sweep.filter(([, v], i) => v > 4 && v > sweep[i - 1]?.[1] && v > sweep[i + 1]?.[1])
  assert.ok(loud.length >= 4)
  for (const [f, peak] of loud)
    assert.ok(
      plotted.some(([hz, v]) => Math.abs(hz - f) < 2 && v > peak * 0.95),
      f + ' Hz'
    )
})

test('Mesh tracks all four pitches together and returns the coupled phase to a split', () => {
  const p = build('Metal')
  const split = insert(p, addPart(p), 'parallel')
  const m = insert(p, split.lanes[0], 'mesh', {
    tune: 220,
    ratioB: 1.5,
    ratioC: 2,
    ratioD: 3,
    pickupA: 0,
    pickupC: 165,
    coupling: 73,
    decay: 88
  })
  const path = filterPath(p, m)
  assert.deepEqual(path.fields, [m.id + '.tune'])
  const session = new Session(p)
  assert.equal(session.param(m, 'ratioB').parse('3:2'), 1.5)
  assert.equal(session.param(m, 'ratioC').parse('A4'), 2)
  assert.equal(session.param(m, 'ratioD').parse('660 Hz'), 3)
  const { cutoff, lines } = math.filterPitches(m, 72)
  assert.equal(cutoff, lines[0])
  assert.deepEqual(lines.map(Math.round), [440, 660, 880, 1320])
  verify(path.stages, [122, 220, 334.2, 441, 680, 2915])
})

test('comparing a pickup silences only its output, even from a soloed stroke', () => {
  const p = library.get('rivet').open().patch
  const {
    fx: [m],
    pad
  } = p.parts[0]
  const session = new Session(p)
  session.select(pad, 'B')
  const line = meshLines[1]
  session.monitor = m.id
  session.band = line.tap
  p.local[pad + 'B'][m.id + '.' + line.pickup] = 144
  const original = structuredClone(p)
  const trial = meshTrial(session, m, line)
  const muted = trial.patch.parts[0].fx[0]
  assert.equal(trial.band, '')
  assert.equal(trial.scope, 'B')
  assert.deepEqual(muted, { ...m, pickupB: 0 })
  assert.equal(trial.patch.local[pad + 'B'][m.id + '.pickupB'], undefined)
  assert.deepEqual(p, original)
  assert.equal(session.band, line.tap)
  assert.deepEqual(meshTrial(session, m, {}).patch.parts[0].fx[0], m)
})

test('pickup comparison can reveal a cancellation and ignores tiny changes near silence', () => {
  const grid = { hz: [400, 800, 1200], x: [0.1, 0.35, 0.5] }
  const a = [0.00001, 0, 0, 1, 3, 4]
  const b = [0.01, 0, 3, 4, 2, 2]
  assert.equal(pickupChange(grid, a, a), undefined)
  assert.deepEqual(pickupChange(grid, a, b), { x: 0.35, hz: 800, a: 1, b: 5 })
  assert.deepEqual(pickupChange(grid, b, a), { x: 0.35, hz: 800, a: 5, b: 1 })
})

test('a muted Mesh line can still be heard on either side of the voice sum', () => {
  for (const shared of [false, true]) {
    const p = build('Pickup')
    const part = addPart(p)
    const m = insert(p, shared ? null : part, 'mesh', { mix: 100, coupling: 90 })
    for (const { pickup } of meshLines) m[pickup] = 0

    const samples = (tap) => play(p, m, tap)(3000).samples
    const silence = samples()
    assert.ok(silence.every((x) => x === 0))
    for (const { tap, pickup } of meshLines) {
      const line = samples(tap)
      assert.ok(difference(silence, line) > 0.001)
      m[pickup] = 100
      assert.deepEqual(samples(), line)
      m[pickup] = 0
    }
  }
})

test('the dot in Comb hears the full ring before the tap or Mix', () => {
  for (const shared of [false, true]) {
    const p = build('Tube')
    const part = addPart(p)
    const m = insert(p, shared ? null : part, 'comb', {
      tune: 315,
      feedback: -91,
      stretch: 45,
      loopDrive: 3,
      tap: 92,
      ratio: 3,
      mix: 0
    })
    const hear = (band) => play(p, m, band)(6000).samples
    const loop = hear('before tap')
    assert.ok(difference(loop, hear('input')) > 0.01)
    assert.ok(difference(loop, hear('wet')) > 0.01)
    m.tap = 0
    assert.deepEqual(loop, hear('wet'))
  }
})

test('loop drive reads the strongest return on a note or a bus', () => {
  for (const kind of ['comb', 'mesh']) {
    for (const shared of [false, true]) {
      const p = build('Loop')
      const part = addPart(p)
      const m = insert(p, shared ? null : part, kind, { tune: 300, mix: 100 })
      const clean = play(p)(4800)
      assert.equal(clean.info().loss[m.id], undefined)
      m.loopDrive = 18
      const driven = play(p)(4800)
      assert.ok(driven.info().loss[m.id] > 1)
      assert.ok(difference(clean.samples, driven.samples) > 0.01)
      if (kind === 'comb') {
        m.feedback = 0
        assert.equal(play(p)(4800).info().loss[m.id], undefined)
      }
    }
  }
})

for (const kind of ['phaser', 'comb', 'mesh']) {
  test(kind + ' headphones keep the wet signal at zero Mix on a part or a shared return', () => {
    for (const shared of [false, true]) {
      const p = build('Headphones')
      const b = addPart(p, 'osc')
      const m = insert(p, shared ? null : b, kind, { mix: 0 })
      const dry = play(p, m)(4000).samples
      const wet = play(p, m, 'wet')(4000).samples
      assert.ok(difference(dry, wet) > 0.01)
      m.mix = 100
      assert.deepEqual(play(p, m)(4000).samples, wet)
    }
  })
}

test('A long combined response keeps the last EQ and Phaser readings', () => {
  const hz = Array.from({ length: 1800 }, (_, i) => 100 + 3 * i)
  for (const read of [math.phaserCurve, (m, hz) => ({ curve: math.eqCurve(m, hz) })]) {
    const m = { notches: 12, gain2: 6 }
    const full = read(m, hz)
    const last = read(m, hz.slice(-10))
    assert.deepEqual(full.curve.slice(-20), last.curve)
    if (last.delay) assert.deepEqual(full.delay.slice(-10), last.delay)
  }
})

test('A dry return, nested filters, levels, wet mix and bypass match the audio path', () => {
  const { other: p } = library.get('pincer').open()
  const b = p.parts[0]
  const split = b.fx[0]
  const extra = chain.branch(p, split)
  const inner = insert(p, extra, 'parallel', { mix: 61 })
  const first = insert(p, inner.lanes[0], 'sweep', { morph: 54, cut: 780 })
  const last = insert(p, b, 'filter', { cut: 9000, q: 21 })
  split.mix = 81
  split.lanes[1].level = 31
  const run = filterPath(p, first)
  assert.deepEqual(run.stages, [split, last])
  assert.deepEqual(run.splits, [split, inner])
  verify(run.stages, [920, 2800])
  split.lanes[0].on = 0
  last.on = 0
  verify(run.stages, [960])
  split.on = 0
  verify(run.stages, [960])
})

test('All EQ bands contribute to the response on either side of a parallel join', () => {
  const { other: p } = library.get('pincer').open()
  const part = p.parts[0]
  const split = part.fx[0]
  const inner = insert(p, split.lanes[1], 'eq', { gain2: -13, width2: 0.29, freq2: 1540 })
  const last = insert(p, part, 'eq', { gain1: 4, gain3: -8 })
  const path = filterPath(p, inner)
  assert.deepEqual(path.stages, [split, last])
  assert.ok(path.fields.includes(inner.id + '.depth'))
  assert.deepEqual(filterPath(p, split).filters, path.filters)
  verify(path.stages, [64, 1540, 5000, 12000])
})

test('a bright parallel blend keeps the circuit phase without a converter notch', () => {
  for (const [kind, hz] of [
    ['transistor', 6100],
    ['edge', 6624],
    ['sweep', 11488],
    ['rise', 8400]
  ]) {
    const p = build('Open')
    const b = addPart(p)
    const stage = insert(p, b, 'parallel')
    const model = insert(p, stage.lanes[0], kind, { cut: 16500, q: 60 })
    const direct = { ...model, mix: 50 }
    const expected = math.transfer(direct, hz, 60, 48000)
    const result = measure([stage], hz, 0.00001, 48000, expected)
    assert.ok(result.db > -1 && result.error < 0.00005, JSON.stringify(result))

    const inner = insert(p, stage.lanes[1], 'parallel', { mix: 71 })
    insert(p, inner.lanes[0], 'filter', { cut: 18000 })
    insert(p, inner.lanes[1], kind, { cut: 13500, mix: 32 })
    insert(p, inner.lanes[1], kind, { cut: 10000 })
    verify([stage], [hz, 15000])
    inner.lanes[1].level = 0
    verify([stage], [hz])
  }
})

test('Only contiguous filters with a common input have one response', () => {
  const { patch: p, other } = library.get('pincer').open()
  const b = p.parts[0]
  const [hp, lp] = b.fx
  insert(p, b, 'drive', {}, 2)
  assert.equal(filterPath(p, lp), undefined)
  const end = insert(p, b, 'filter')
  assert.deepEqual(filterPath(p, lp).stages, [lp, end])
  assert.equal(filterPath(p, hp), undefined)

  const [stage] = other.parts[0].fx
  stage.kind = 'groups'
  assert.equal(filterPath(other, stage), undefined)
  assert.equal(filterPath(other, stage.lanes[0].fx[0]), undefined)
})
