'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { roomSurfaces } = require('../../src/knf/patch/catalog.js')
const { play, difference } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert, replace } = require('../../src/editor/model/compose.js')
const { validate } = require('../../src/editor/model/material.js')
const { pagesFor, pageForField } = require('../../src/editor/model/pages.js')

function space() {
  const p = build('Space')
  addPart(p, 'osc', 'Tone', '', { shape: 0 }, { s: 100 })
  const room = insert(p, null, 'room', { mix: 100, size: 82 })
  return { p, room }
}

test('Bloom shifts the plotted peak continuously without moving pre-delay or decay', () => {
  const { room } = space()
  const plain = math.room(room)
  let previous = plain.rise
  assert.equal(previous, 0)
  for (let bloom = 1; bloom <= 100; ++bloom) {
    const space = math.room({ ...room, bloom })
    assert.deepEqual(space.arrivals, plain.arrivals)
    assert.equal(space.decay, plain.decay)
    assert.ok(space.rise > previous)
    previous = space.rise
  }
})

test('Room follows a target to its editor and keeps common controls on screen', () => {
  const layout = pagesFor(space().room)
  const tone = pageForField(layout, 0, 'bassFreq')
  assert.equal(layout.pages[tone].label, 'Tone')
  for (const key of ['bassTime', 'dampFreq', 'decay', 'damp', 'cut', 'size', 'mix'])
    assert.equal(pageForField(layout, tone, key), tone)
  assert.equal(pageForField(layout, tone, 'bloom'), 0)
  for (const key of ['distance', 'wallSpan', 'ceiling'])
    assert.equal(layout.pages[pageForField(layout, tone, key)].label, 'Place')
  for (const { level, highs } of roomSurfaces) {
    const walls = pageForField(layout, tone, level)
    assert.equal(layout.pages[walls].label, 'Walls')
    for (const key of [highs, 'distance', 'position', 'balance', 'width', 'size', 'mix'])
      assert.equal(pageForField(layout, walls, key), walls)
  }
})

test('Room shows the decay of its feedback filters at the playing rate', () => {
  for (const rate of [44100, 96000]) {
    const grid = [0, 280, 1700, 5600, rate / 2]
    const m = { decay: 1000, bassTime: 0.5, damp: 50 }
    const response = (fields) => math.room({ ...m, ...fields }, rate, grid)
    const { bass, treble, curve } = response()
    assert.equal(curve[0], bass)
    assert.equal(bass, 500)
    assert.equal(curve.at(-1), Math.fround(treble))
    assert.ok(response({ bassFreq: 600 }).curve[1] < curve[1])
    assert.ok(response({ dampFreq: 11000 }).curve[3] > curve[3])
    assert.ok(response({ bassTime: 1, damp: 0 }).curve.every((x) => x === 1000))
  }
})

test('Room placement moves six first arrivals around the dry hit, leaving the tail in place', () => {
  const { room } = space()
  const near = math.room({ ...room, distance: 10 })
  const far = math.room({ ...room, distance: 85 })
  assert.ok(far.firstReflection < near.firstReflection)
  const times = near.early.map((r) => r.ms)
  assert.equal(near.firstReflection, Math.min(...times))
  assert.equal(near.lastReflection, Math.max(...times))
  assert.deepEqual(near.arrivals, far.arrivals)
  assert.equal(near.early.length, 6)
  const walls = near.early.filter((r) => r.contact)
  assert.equal(walls.length, 4)
  for (const {
    contact: { x, y }
  } of walls) {
    assert.ok(Math.min(x, y, 1 - x, 1 - y) < 1e-8)
  }
  const mirror = (position) =>
    math.room({ ...room, distance: 62, position }).early.sort((a, b) => a.ms - b.ms)
  const left = mirror(-81)
  const right = mirror(81)
  for (const [i, ray] of left.entries()) {
    assert.equal(ray.ms, right[i].ms)
    assert.ok(Math.abs(ray.left - right[i].right) < 1e-8)
  }
})

test('Room measures the first and last reflections that still return', () => {
  const open = { distance: 60, ...Object.fromEntries(roomSurfaces.map(({ level }) => [level, 0])) }
  assert.equal(math.room(open).firstReflection, 0)
  const one = math.room({ ...open, reflectBack: 100 })
  assert.equal(one.firstReflection, one.early[3].ms)
  assert.equal(one.lastReflection, one.firstReflection)
})

test('Early listens to the wall returns even at zero mix, before bloom or pitch in the loop', () => {
  const { p, room } = space()
  room.mix = 0
  const silent = play(p, room, 'early')().samples
  assert.ok(silent.every((v) => v === 0))
  room.distance = 80
  room.position = 50
  const before = play(p, room, 'early')()
  assert.ok(difference(before.samples, before.right) > 0.005)
  room.bassTime = 0.3
  room.bassFreq = 500
  room.dampFreq = 12000
  room.bloom = 70
  insert(p, room, 'transpose', { mix: 100 })
  assert.deepEqual(before.samples, play(p, room, 'early')().samples)
  room.width = 0
  const mono = play(p, room, 'early')()
  assert.deepEqual(mono.samples, mono.right)
})

test('Room can isolate the walls or the diffuse field without changing either one', () => {
  const { p, room } = space()
  room.distance = 62
  room.position = -55
  const mix = play(p, room, 'wet')()
  const early = play(p, room, 'early')()
  room.balance = -100
  const near = play(p, room, 'wet')()
  const diffuse = play(p, room, 'late')()
  room.balance = 100
  const late = play(p, room, 'wet')()
  const rays = math.room(room).early
  assert.ok(rays.every((ray) => ray.ms > 0 && !ray.left && !ray.right))
  const monitor = play(p, room, 'early')()
  room.position = room.distance = room.balance = 0
  const tail = play(p, room, 'wet')()
  for (const key of ['samples', 'right']) {
    assert.deepEqual(near[key], early[key])
    assert.deepEqual(monitor[key], early[key])
    assert.deepEqual(late[key], tail[key])
    assert.deepEqual(late[key], diffuse[key])
    assert.ok(
      difference(
        mix[key],
        near[key].map((x, i) => x + late[key][i])
      ) < 1e-6
    )
  }
})

test('the six surface taps add to Early before balance and leave Late untouched', () => {
  const { p, room } = space()
  Object.assign(room, { distance: 60, position: -40, width: 81, balance: 70 })
  const tail = play(p, room, 'late')()
  const before = math.room(room).early
  roomSurfaces.forEach(({ level, highs }, i) => {
    room[level] = i * 37
    room[highs] = 100 - i * 20
  })
  const after = math.room(room).early
  const each = roomSurfaces.map(({ tap }) => play(p, room, tap)())
  const early = play(p, room, 'early')()
  const late = play(p, room, 'late')()
  for (const [i, { level }] of roomSurfaces.entries()) {
    assert.equal(after[i].ms, before[i].ms)
    assert.ok(Math.abs(after[i].left - (before[i].left * room[level]) / 100) < 1e-7)
  }
  for (const ch of ['samples', 'right']) {
    assert.deepEqual(late[ch], tail[ch])
    assert.ok(each[0][ch].every((x) => x === 0))
    assert.ok(each.slice(1).every((w) => w[ch].some((x) => Math.abs(x) > 1e-5)))
    const sum = early[ch].map((_, n) => each.reduce((a, f) => a + f[ch][n], 0))
    assert.ok(difference(sum, early[ch]) < 1e-6)
  }
})

test('moving walls changes the first reflections without retuning the late sound', () => {
  const { p, room } = space()
  Object.assign(room, { distance: 40, position: -15, bloom: 55, motion: 12 })
  const original = math.room(room)
  const before = play(p, room, 'early')()
  const late = play(p, room, 'late')()
  room.ceiling = 0.5
  const lower = math.room(room)
  assert.deepEqual(lower.early.slice(0, -1), original.early.slice(0, -1))
  assert.ok(lower.early.at(-1).ms < original.early.at(-1).ms)
  assert.ok(difference(before.samples, play(p, room, 'early')().samples) > 1e-4)

  room.wallSpan = 1.75
  const wider = math.room(room)
  assert.ok(wider.separation > original.separation)
  assert.ok(wider.early[0].ms > original.early[0].ms)
  const after = play(p, room, 'late')()
  for (const side of ['samples', 'right']) assert.deepEqual(after[side], late[side])
})

test('the tail colours the return while leaving the first reflections alone', () => {
  const { p, room } = space()
  const plain = play(p)()
  const pitch = insert(p, room, 'transpose', { mix: 75 })
  const shifted = play(p)()
  const early = 1000
  assert.ok(plain.samples.slice(0, early).some((x) => Math.abs(x) > 0.001))
  assert.deepEqual(shifted.samples.slice(0, early), plain.samples.slice(0, early))
  assert.ok(difference(shifted.samples, plain.samples) > 0.01)
  pitch.on = 0
  assert.deepEqual(play(p)().samples, plain.samples)
})

test('exchanging a room for a delay keeps the chain inside the loop', () => {
  const { p, room } = space()
  const shift = insert(p, room, 'shifter')
  for (const kind of ['echo', 'room']) {
    replace(p, room, kind)
    assert.equal(room.fx[0], shift)
    assert.equal(p.bus.length, 1)
    validate(p)
  }
})

test('monitor the return through a nested delay across uneven blocks', () => {
  const { p, room } = space()
  room.motion = 61
  room.bloom = 82
  const delay = insert(p, room, 'echo', { time: 3, feedback: 30 })
  insert(p, delay, 'filter')
  const tail = play(p, room, 'tail')().samples
  assert.ok(difference(tail, play(p, room, 'wet')().samples) > 0.01)
  assert.ok(tail.some((x) => Math.abs(x) > 0.01))
  const render = play(p, room, 'tail')
  const split = [971, 343, 1638, 15048].flatMap((n) => [...render(n).samples])
  assert.deepEqual(Float32Array.from(split), tail)
})
