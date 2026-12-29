'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const { chain } = require('../../src/editor/model/chain.js')
const { addPart, insert, route, replace } = require('../../src/editor/model/compose.js')
const { copyInsert, pasteInsert } = require('../../src/editor/model/transfer.js')
const { validate, media } = require('../../src/editor/model/material.js')
const { incoming, copy } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { offered } = require('../../src/editor/model/assignment.js')
const { pagesFor, pageForField } = require('../../src/editor/model/pages.js')
const { echoSpan } = require('../../src/editor/model/timing.js')
const { plotHandles } = require('../../src/editor/modules/handles.js')

test('nearby tap intervals have separate grips within a small display', () => {
  const plot = {
    clientWidth: 212,
    clientHeight: 64,
    trace: () => () => {},
    hasAttribute: () => false
  }
  const points = [2, 3, 5, 6, 8, 10, 11, 14].map((at, i) => ({
    x: 0.05 + (0.9 * at) / 14,
    y: 0.5 - ([7, 12, 14, 7, 19, 14, 12, 0][i] / 48) * 0.74,
    handle(x, y) {
      this.at = { x, y, w: plot.clientWidth, h: plot.clientHeight }
    }
  }))
  const handles = plotHandles(plot, points, (p) => p)
  handles.position(23)
  for (const a of points) {
    const { x, y, w, h } = a.at
    assert.ok(x * w >= 10 && x * w <= w - 10)
    assert.equal(handles.closest(points[0], a.at), a)
    for (const b of points) {
      if (a !== b) assert.ok(Math.abs(x - b.at.x) * w >= 21 || Math.abs(y - b.at.y) * h >= 16)
    }
  }
})

function sound(time) {
  const p = build('Clock')
  addPart(p, 'osc', 'Bell', '', { shape: 0 }, { s: 100 })
  const delay = insert(p, null, 'echo', { time, spread: 0, feedback: 70, mix: 100 })
  return { p, delay }
}

test('the ruler brings short times into reach without flickering between scales', () => {
  const small = echoSpan(30)
  assert.ok(30 / small >= 1 / 8 && 30 / small <= 1 / 3)
  const next = echoSpan(small / 3 + 1, small)
  assert.equal(next, small * 2)
  assert.equal(echoSpan(small / 3 - 1, next), next)
  assert.equal(echoSpan(1400, small), echoSpan(2000))
})

test('the stereo ruler follows both paths through cross-feedback', () => {
  const { delay } = sound(200)
  delay.spread = 50
  delay.feedback = 80
  function arrivals(width) {
    const [, , , taps] = math.echo({ ...delay, width })
    const map = new Map()
    for (let i = 0; i < taps.length; i += 3)
      map.set(Math.round(taps[i] * 1000), [taps[i + 1], taps[i + 2]])
    return map
  }
  const separate = arrivals(0)
  assert.deepEqual(separate.get(400), [0.76, 0])
  assert.deepEqual(separate.get(520), [0, 0.76])
  const bounce = arrivals(100)
  assert.deepEqual(bounce.get(460), [0.76, 0.76])
  assert.equal(bounce.has(400), false)
  assert.deepEqual(arrivals(50).get(460), [0.38, 0.38])
})

test('Diffuser draws the actual stereo burst including the last sample at Length', () => {
  const p = build('Pulse')
  const samples = new Float32Array(2400)
  samples[128] = 0.1
  const id = media.fromSamples(samples, 48000, 'Click')
  addPart(p, 'take', 'Pulse', '', { asset: { id }, track: 0, fade: 0 }, { a: 0.1, s: 100 })
  const m = insert(p, null, 'diffuser', { time: 20, density: 67, balance: 19, mix: 0 })
  const pulse = play(p, m)(1500).samples[128]
  const { samples: left, right } = play(p, m, 'wet')(1500)
  const power = math.diffusion(m, 961)
  assert.ok(pulse > 0)
  for (const [i, ch] of [left, right].entries()) {
    for (let j = 0; j <= 960; ++j) {
      const energy = (ch[j + 128] / pulse) ** 2
      assert.ok(Math.abs(energy - power[961 * i + j]) < 1e-6)
    }
    assert.ok(ch.subarray(128 + 961).every((sample) => sample === 0))
  }
})

test('each tap hears the same trip without changing what feeds the next one', () => {
  const { p, delay } = sound(40)
  insert(p, delay, 'drive', { drive: 14 })
  const original = play(p)(5600)
  const repeats = play(p, delay, 'repeats')(5600)
  Object.assign(delay, {
    tapAt1: 25,
    tapLevel1: 50,
    tapPan1: -100,
    tapAt2: 75,
    tapLevel2: 45,
    tapPan2: 100
  })
  const wet = play(p)(5600)
  const a = play(p, delay, 'tap 1')(5600)
  const b = play(p, delay, 'tap 2')(5600)
  const end = play(p, delay, 'end')(5600)
  const first = (x) => x.findIndex((sample) => Math.abs(sample) > 1e-6)
  assert.equal(first(a.right), -1)
  assert.equal(first(b.samples), -1)
  assert.equal(first(b.right) - first(a.samples), 960)
  assert.equal(first(end.samples) - first(a.samples), 1440)
  for (const ch of ['samples', 'right']) {
    const sum = a[ch].map((v, i) => v + b[ch][i] + end[ch][i])
    assert.ok(difference(sum, wet[ch]) < 1e-6)
    assert.deepEqual(original[ch], end[ch])
  }
  delay.tapLevel8 = 0
  assert.deepEqual(play(p, delay, 'repeats')(5600).samples, repeats.samples)
  assert.deepEqual(play(p, delay, 'end')(5600).samples, new Float32Array(5600))
  const [, , , taps] = math.echo(delay)
  assert.deepEqual(
    [0, 3, 6, 9].map((i) => Math.round(taps[i] * 1000)),
    [10, 30, 50, 70]
  )
  assert.equal(taps[2], 0)
  assert.equal(taps[4], 0)
})

test('tap meters follow the pitched signal in either speaker and clear after each report', () => {
  const { p, delay } = sound(100)
  Object.assign(delay, { tapAt1: 50, tapLevel1: 90, tapTune1: 7, tapPan1: 100, feedback: 0 })
  const render = play(p)
  const { info } = render(2112)
  assert.equal(info().outlets[delay.id], undefined)
  const { samples, right } = render(2304)
  const taps = info().outlets[delay.id]
  assert.ok(taps[0] > 0)
  assert.ok(taps.slice(1).every((v) => v === 0))
  assert.ok(samples.every((v) => Math.abs(v) < 1e-6))
  assert.ok(right.some((v) => Math.abs(v) > 0.01))
  assert.equal(info().outlets[delay.id], undefined)
  render(2048)
  assert.ok(info().outlets[delay.id].at(-1) > 0)
})

test('hearing the end after FX shapes the first echo without changing the other heads or loop', () => {
  const { p, delay } = sound(40)
  insert(p, delay, 'drive', { drive: 18 })
  delay.tapLevel1 = 80
  const hear = (tap) => play(p, delay, tap)(6400).samples
  const before = hear('end')
  const early = hear('tap 1')
  const loop = hear('repeats')
  delay.tapAfter = 1
  const after = hear('end')
  assert.ok(difference(before.subarray(1920, 3840), after.subarray(1920, 3840)) > 0.01)
  assert.deepEqual(hear('tap 1'), early)
  assert.deepEqual(hear('repeats'), loop)
  assert.equal(media.open(media.pack(p)).patch.bus[0].tapAfter, 1)
  assert.equal(pagesFor(delay).pages[pageForField(pagesFor(delay), 0, 'tapAfter')].id, 'taps')
})

test('tuning an echo changes only that listener, including the end after inserts', () => {
  const { p, delay } = sound(85)
  insert(p, delay, 'drive', { drive: 10 })
  Object.assign(delay, { tapLevel1: 60, tapPan1: 70, tapAfter: 1 })
  const hear = (tap) => play(p, delay, tap)(20480).samples
  const repeats = hear('repeats')
  const end = hear('end')
  const first = hear('tap 1')
  delay.tapTune1 = -12
  const lowered = hear('tap 1')
  assert.ok(difference(first, lowered) > 0.01)
  assert.deepEqual(hear('end'), end)
  delay.tapTune8 = 7
  assert.ok(difference(hear('end'), end) > 0.01)
  assert.deepEqual(hear('tap 1'), lowered)
  assert.deepEqual(hear('repeats'), repeats)
})

test('moving a tapped rhythm keeps its positions, routes and sparse defaults on disk', () => {
  const { p, delay } = sound(240)
  const original = media.pack(p)
  assert.ok(!Object.keys(original.bus[0]).some((k) => k.startsWith('tap')))
  assert.deepEqual(media.open(original).patch.bus[0], delay)
  Object.assign(delay, { tapAt2: 60, tapLevel2: 84, tapPan2: -64, tapTune2: 7, tapLevel8: 0 })
  route(p, 'wheel', delay, 'tapAt2', 20)
  const saved = media.open(media.pack(p)).patch
  assert.deepEqual(saved.bus[0], delay)
  assert.deepEqual(saved.links, p.links)
  assert.deepEqual(play(p)(9800).samples, play(saved)(9800).samples)
})

test('fractions place taps and only used slots appear in assignment menus', () => {
  const { p, delay } = sound(400)
  route(p, 'wheel', delay, 'tapLevel5', 70)
  route(p, 'pressure', delay, 'tapTune6', 7)
  const s = new Session(p)
  const m = s.p.bus[0]
  const keys = () => offered(s, m)
  assert.ok(keys().includes('tapPan5'))
  assert.ok(keys().includes('tapLevel6'))
  assert.ok(!keys().includes('tapPan2'))
  s.update(m, 'tapLevel2', 80)
  const pos = s.param(m, 'tapAt2')
  pos.set(pos.parse('2/3'))
  assert.ok(Math.abs(pos.value - 200 / 3) < 1e-9)
  assert.equal(pos.format(), '2/3')
  assert.equal(pos.parse('17.3%'), 17.3)
  assert.equal(pos.format(31.2), '31.2 %')
  const layout = pagesFor(m)
  for (const key of ['tapLevel2', 'tapAt2', 'tapPan2', 'tapTune2']) {
    assert.ok(keys().includes(key))
    assert.equal(layout.pages[pageForField(layout, 0, key)].id, 'taps')
  }
  assert.equal(pageForField(layout, 1, 'feedback'), 1)
  assert.equal(pageForField(layout, 1, 'spread'), 0)
})

test('the tap grid follows the trip length without moving existing taps', () => {
  const { p, delay } = sound(1250)
  delay.sync = 1
  const s = new Session(p)
  const m = s.p.bus[0]
  const pos = s.param(m, 'tapAt1')
  assert.deepEqual(pos.detents, [10, 20, 30, 40, 50, 60, 70, 80, 90])
  pos.set(30)
  s.param(m, 'time').set(1750)
  assert.equal(pos.detents.length, 13)
  assert.equal(pos.format(pos.detents[5]), '3/7')
  assert.equal(pos.format(), '3/10')
  s.param(m, 'time').set(1000)
  assert.ok(pos.detents.includes(37.5))
  assert.ok(pos.detents.some((v) => pos.format(v) === '1/3'))
})

test('Freeze belongs to the ringing loop and never to the saved patch', () => {
  const { p, delay } = sound(40)
  delay.spread = 50
  const hall = insert(p, delay, 'room')
  const original = media.pack(p)
  const render = play(p)
  const { post, info } = render(7200)
  const hold = (m, down) => post({ type: 'freeze', id: m.id, down })
  hold(delay, true)
  hold(hall, true)
  render(512)
  assert.deepEqual(info().frozen, { [delay.id]: [1920, 2496], [hall.id]: [0, 0] })
  hold(hall, false)
  render(512)
  assert.deepEqual(info().frozen, { [delay.id]: [1920, 2496] })
  assert.deepEqual(media.pack(p), original)
  const changed = copy(p)
  changed.bus[0].time = 120
  post({ type: 'program', patch: changed, restart: false })
  render(512)
  assert.deepEqual(info().frozen[delay.id], [1920, 2496])
  post({ type: 'panic' })
  render(512)
  assert.deepEqual(info().frozen, {})
  render(2048)
  hold(delay, true)
  post({ type: 'program', patch: p, restart: true })
  render(512)
  assert.deepEqual(info().frozen, {})
})

test('repeat processors change the second echo and leave the first alone', () => {
  const { p, delay } = sound(10)
  const plain = play(p)(3200)
  const shift = insert(p, delay, 'shifter', { shift: 100, spread: 0, mix: 100 })
  const inside = play(p)(3200)
  assert.deepEqual(inside.samples.subarray(0, 960), plain.samples.subarray(0, 960))
  assert.ok(difference(inside.samples, plain.samples) > 0.02)
  const feed = play(p, delay, 'repeats')(3200)
  const solo = play(p, shift)(3200)
  assert.ok(feed.samples.slice(480, 960).some((x) => Math.abs(x) > 0.01))
  assert.ok(difference(feed.samples, solo.samples) > 0.01)
  chain.move(p, shift, p.bus, 0)
  assert.ok(difference(play(p)(960).samples, plain.samples) > 0.02)
})

test('sub-block feedback, sidechain and monitor positions survive arbitrary host boundaries', () => {
  const { p, delay } = sound(0.3)
  Object.assign(delay, { tapAt7: 2, tapLevel7: 31 })
  const second = insert(p, delay, 'echo', { time: 0.7, spread: 32 })
  const cloud = insert(p, delay, 'diffuser', { time: 15 })
  const comp = insert(p, second, 'compressor', { listen: p.parts[0].id, threshold: -36 })
  insert(p, second, 'drive', { drive: 20 })
  for (const [probe, band] of [
    [undefined],
    [delay, 'wet'],
    [delay, 'tap 7'],
    [cloud, 'wet'],
    [comp, 'detector'],
    [second, 'repeats']
  ]) {
    const whole = play(p, probe, band)(4096).samples
    const render = play(p, probe, band)
    const split = [1, 23, 47, 56, 296, 3673].flatMap((n) => [...render(n).samples])
    assert.deepEqual(Float32Array.from(split), whole)
    assert.ok(whole.some((x) => Math.abs(x) > 0.001))
  }
})

test('move, split, borrow and replace preserve the identity of the repeat path', () => {
  const { p, delay } = sound(200)
  const filter = insert(p, null, 'filter')
  const shift = insert(p, delay, 'shifter')
  route(p, 'wheel', shift, 'shift', 28)
  const path = chain.movePaths(p, filter).find((item) => item.owner === delay)
  chain.move(p, filter, path.owner.fx, 0)
  const stage = chain.split(p, filter)
  assert.deepEqual(delay.fx, [stage, shift])
  assert.throws(() => chain.move(p, delay, stage.lanes[0].fx), /itself/)
  const other = sound(400)
  const sub = pasteInsert(other.p, copyInsert(p, delay), other.delay)
  assert.equal(incoming(other.p, sub.fx[1].id)[0].key, 'shift')
  validate(other.p)
  replace(p, delay, 'chorus')
  assert.deepEqual(p.bus, [delay, stage, shift])
  replace(p, delay, 'echo')
  assert.deepEqual(delay.fx, [])
  assert.equal(incoming(p, shift.id).length, 1)
  validate(p)
  const bad = copy(p)
  bad.bus[2].fx = []
  assert.throws(() => validate(bad))
})
