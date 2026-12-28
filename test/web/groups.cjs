'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play, difference } = require('./support/stereo.cjs')
const { groups } = require('../../src/editor/model/groups.js')
const { chain } = require('../../src/editor/model/chain.js')
const { build } = require('../../src/editor/model/create.js')
const { copy } = require('../../src/editor/model/patch.js')
const { addPart, insert, remove, route, addMod } = require('../../src/editor/model/compose.js')
const { changes } = require('../../src/editor/model/changes.js')
const { validate } = require('../../src/editor/model/material.js')
const { copyParts, localParts, paste } = require('../../src/editor/model/transfer.js')
const { limits } = require('../../src/knf/patch/catalog.js')

function chord() {
  const p = build('Reeds')
  const a = addPart(p, 'osc', 'Reed', '', { shape: 0, pitch: -7 }, { s: 90, pan: -48 })
  const b = addPart(p, 'osc', 'Air', '', { shape: 1, pitch: 5 }, { s: 80, pan: 23 })
  const low = addPart(p, 'osc', 'Bass', '', { shape: 2, pitch: -12 }, { s: 90, pan: 36 })
  p.main.level = -24
  p.echo.on = 0
  return { p, a, b, low }
}

const frames = 3217
const render = (p, probe, band) => play(p, probe, band)(frames)
const sum = (a, b) => a.map((v, i) => v + b[i])

test('two parts drive one common nonlinear insert while the bass goes straight through', () => {
  const { p, a, b, low } = chord()
  const dry = render(p)
  const drive = { drive: 29, type: 1, mix: 100 }
  const bass = copy(p)
  bass.parts.splice(0, 2)
  const untouched = render(bass)
  const pair = copy(p)
  pair.parts.pop()
  insert(pair, null, 'drive', drive)
  const together = render(pair)
  const separate = copy(pair)
  separate.bus = []
  for (const part of separate.parts) insert(separate, part, 'drive', drive)
  assert.ok(difference(together.samples, render(separate).samples) > 1e-3)

  const wind = groups.add(p, [a, b], 'Wind')
  assert.deepEqual(groups.members(p), [low])
  const effect = insert(p, wind, 'drive', drive)
  const mixer = groups.mixer(p)
  const before = render(p, mixer, 'input')
  const heard = render(p, wind)
  const all = render(p)
  const nested = chain.split(p, effect)
  const still = render(p)
  for (const channel of ['samples', 'right']) {
    assert.deepEqual(before[channel], dry[channel])
    assert.deepEqual(heard[channel], together[channel])
    assert.deepEqual(all[channel], still[channel])
    assert.ok(difference(all[channel], sum(untouched[channel], together[channel])) < 1e-7)
  }

  wind.on = 0
  assert.deepEqual(render(p).samples, untouched.samples)
  assert.deepEqual(render(p, nested).samples, together.samples)
  mixer.mix = 0
  assert.deepEqual(render(p).samples, dry.samples)
})

test('group inputs follow identity through reorder, migration, level changes and removal', () => {
  const { p, a, b, low } = chord()
  const x = groups.add(p, [a], 'Centre')
  const y = groups.add(p, [b], 'Side')
  const z = groups.add(p, [low], 'Floor')
  insert(p, y, 'room')
  const weight = addMod(p, 'macro', 'Balance', { value: 50 })
  route(p, weight, x, 'level', -50)
  const bass = render(p, z)
  const delayed = render(p, y)
  const saved = copy(p)
  x.level = 73
  assert.deepEqual(changes(saved, p), [{ id: x.id, key: 'level', value: 73, scope: '' }])
  x.on = 0
  groups.lanes(p).reverse()
  assert.deepEqual(render(p, z).right, bass.right)
  assert.deepEqual(render(p, y).samples, delayed.samples)

  const before = copy(p)
  groups.setMembers(p, y, [low, a])
  assert.equal(changes(before, p), null)
  assert.deepEqual(groups.members(p, y), [a, low])
  assert.deepEqual(groups.members(p), [b])
  assert.equal(groups.destination(p, b), undefined)
  assert.deepEqual(groups.members(p, x), [])
  assert.deepEqual(groups.members(p, z), [])
  for (const group of [x, y, z]) assert.ok(remove(p, group))
  validate(p)
  assert.equal(p.links.length, 0)
  assert.equal(p.bus.length, 0)
  assert.ok(p.parts.every((part) => !part.output))
})

test('reassigning a held note eases into a group and undo follows the current balance', () => {
  const p = build('Move')
  const a = addPart(
    p,
    'osc',
    'Sine',
    '',
    { shape: 0, width: 0, pitch: -12 },
    { a: 1, d: 1, s: 100 }
  )
  p.echo.on = 0
  const quiet = groups.add(p, [], 'Quiet')
  quiet.level = 0
  groups.add(p, [], 'Spare')

  const run = play(p)
  const reference = play(copy(p))
  const { post } = run(1303)
  reference(1303)
  const update = () => post({ type: 'program', patch: p })
  const check = (frames, gain) => {
    const actual = run(frames)
    const dry = reference(frames)
    for (const key of ['samples', 'right']) {
      const expected = dry[key].map((v, i) => v * gain(i))
      assert.ok(difference(actual[key], expected) < 1e-7)
    }
  }

  groups.assign(p, [a], quiet)
  update()
  const fade = 192 // 4 ms at 48 kHz
  check(37, (i) => 1 - i / fade)
  groups.lanes(p).reverse()
  update()
  check(29, (i) => 1 - (37 + i) / fade)
  groups.assign(p, [a], null)
  update()
  check(127, (i) => Math.min(1, 1 - (66 - i) / fade))

  groups.assign(p, [a], quiet)
  update()
  post({ type: 'on', key: 63, v: 91, id: 'fresh' })
  check(420, (i) => Math.max(0, 1 - i / fade))
})

test('a local duplicate keeps its group and borrowing into another instrument ignores coincident ids', () => {
  const { p, a, b } = chord()
  const shared = groups.add(p, [a, b], 'Body')
  const clone = paste(p, localParts(p, [a]))
  assert.equal(groups.destination(p, clone), shared)
  const other = chord()
  const unrelated = groups.add(other.p, [other.a], 'Drift')
  assert.equal(shared.id, unrelated.id)
  const borrowed = paste(other.p, copyParts(p, [a]))
  assert.equal(groups.destination(other.p, borrowed), undefined)
  validate(other.p)
  validate(p)
})

test('groups receive only parts and can only precede the shared chain', () => {
  const { p, a, b } = chord()
  const filter = insert(p, null, 'filter')
  const group = groups.add(p, [b], 'Together')
  const branch = insert(p, group, 'parallel')
  const invalid = (mutate) => {
    const data = copy(p)
    mutate(data)
    assert.throws(() => validate(data))
  }
  invalid((q) => q.bus.reverse())
  invalid((q) => q.parts[0].fx.push(q.bus.shift()))
  invalid((q) => q.bus[0].lanes.splice(0))
  invalid((q) => (q.parts[0].output = filter.id))
  invalid((q) => (q.parts[0].output = branch.lanes[0].id))
  assert.throws(() => chain.move(p, filter, p.bus, 0))
  assert.throws(() => chain.split(p, p.bus[0]))
  assert.throws(() => chain.move(p, p.bus[0], a.fx))
  while (groups.canAdd(p)) groups.add(p, [])
  assert.equal(groups.lanes(p).length, limits.bus - 5)
  assert.throws(() => groups.add(p, [b]))
  validate(p)
})
