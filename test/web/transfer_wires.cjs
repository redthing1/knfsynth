'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { renderNote } = require('./setup.cjs')
const { branch } = require('../../src/editor/model/branch.js')
const { build } = require('../../src/editor/model/create.js')
const {
  addMod,
  addPad,
  addPart,
  addSource,
  insert,
  replace,
  route
} = require('../../src/editor/model/compose.js')
const { media, validate } = require('../../src/editor/model/material.js')
const {
  addWire,
  audioGraph,
  sourceTree,
  wireBetween,
  wiresFrom
} = require('../../src/editor/model/oscillators.js')
const { incoming, read, write } = require('../../src/editor/model/patch.js')
const { forStroke } = require('../../src/editor/model/selection.js')
const {
  copyInsert,
  copySource,
  pasteInsert,
  pasteSource
} = require('../../src/editor/model/transfer.js')

function diamond() {
  const p = build('Fork', 'Drum')
  const pad = addPad(p, 'Metal', 48)
  const part = addPart(p, 'wave', 'Body', pad.id)
  const root = part.sources[0]
  const a = addSource(p, part, 'osc', { ratio: 3 }, root, { depth: 17 })
  const b = addSource(p, part, 'pulse', { ratio: 2 }, root, { depth: 23 })
  const tip = addSource(p, part, 'osc', { ratio: 1.5 }, a, { depth: 14 })
  const fork = addWire(p, part, tip, b, { link: 1, depth: 7 })
  const motion = addMod(p, 'macro', 'Bite')
  const sweep = route(p, motion, fork, 'depth', 12)
  route(p, motion, wireBetween(part, tip, a), 'depth', 8)
  write(p, fork, 'depth', 41, pad.id + 'B')
  write(p, sweep, 'amount', -9, pad.id + 'B')
  return { p, part, root, a, b, tip, motion }
}

test('splitting a diamond copies its driver once and moving it preserves both wires', () => {
  const { p, part, root, motion } = diamond()
  const hit = () => renderNote(validate(p), { pad: part.pad, keys: [48], alt: true, frames: 4096 })
  const before = hit()
  assert.ok(before.some((value) => Math.abs(value) > 0.001))
  const high = branch.split(p, part, root)
  assert.equal(part.sources.length, 8)
  assert.equal(part.wires.length, 8)
  assert.equal(p.mods.length, 1)
  const next = part.wires.slice(4)
  const moved = branch.separate(p, part, high)
  assert.deepEqual(moved.wires, next)
  assert.equal(part.wires.length, 4)
  assert.equal(moved.sources.length, 4)
  const [link] = incoming(p, next.at(-1).id, 'depth')
  assert.equal(link.from, motion.id)
  assert.equal(read(p, link, 'amount', moved.pad + 'B'), -9)
  assert.ok(hit().every((value, i) => Math.abs(value - before[i]) < 1e-6))
})

test('a copied dormant oscillator keeps its inputs, stroke depths and tuning', () => {
  const { p, part, root, a, motion } = diamond()
  const ref = addSource(p, part, 'osc', { pitch: 7 })
  a.follows = ref.id
  route(p, motion, a, 'ratio', 0.5)
  replace(p, ref, 'noise')
  replace(p, a, 'noise')
  const bundle = copySource(p, part, root)
  assert.equal(bundle.sources.length, 5)
  assert.equal(sourceTree(part, root)[0].size, bundle.sources.length)
  const other = build('Bell')
  const destination = addPart(other)
  const copied = pasteSource(other, forStroke(bundle, 'B'), destination)
  const [carrier, first, second, driver, tuning] = copied.sources
  assert.equal(audioGraph(destination).edges.length, 2)
  replace(other, first, 'osc')
  replace(other, tuning, 'osc')
  assert.equal(first.follows, tuning.id)
  assert.equal(tuning.level, 0)
  assert.equal(audioGraph(destination).edges.length, 4)
  assert.ok(wireBetween(destination, first, carrier))
  const fork = wireBetween(destination, driver, second)
  assert.equal(fork.depth, 41)
  assert.equal(incoming(other, fork.id, 'depth')[0].amount, -9)
  assert.equal(incoming(other, first.id, 'ratio')[0].from, other.mods[0].id)
  assert.deepEqual(media.open(media.pack(other)).patch, other)
})

test('a new receiver inherits a single gesture but never picks a side of a fork', () => {
  const { p, part, a, tip, motion } = diamond()
  const old = wiresFrom(part, a)[0]
  const gesture = route(p, motion, old, 'depth', 14, 'velocity')
  write(p, old, 'depth', 35, part.pad + 'B')
  write(p, gesture, 'amount', -7, part.pad + 'B')
  const other = build('Bell')
  const target = addPart(other)
  const carrier = target.sources[0]
  const attach = (m) =>
    pasteSource(other, forStroke(copySource(p, part, m), 'B'), target, carrier, 1).node
  const borrowed = wireBetween(target, attach(a), carrier)
  assert.equal(borrowed.link, 1)
  assert.equal(borrowed.depth, 35)
  const [link] = incoming(other, borrowed.id, 'depth')
  assert.equal(link.from, other.mods[0].id)
  assert.equal(link.via, 'velocity')
  assert.equal(link.amount, -7)

  const fresh = wireBetween(target, attach(tip), carrier)
  assert.equal(fresh.link, 1)
  assert.equal(incoming(other, fresh.id, 'depth').length, 0)
  assert.equal(other.mods.length, 1)
  validate(other)
})

test('two filter inputs borrow their common driver and its assignments once', () => {
  const { p, part, a, b } = diamond()
  const split = insert(p, part, 'parallel')
  insert(p, split.lanes[0], 'edge', { driver: a.id, fm: 7 })
  insert(p, split.lanes[1], 'sweep', { driver: b.id, fm: -4 })
  const other = build('Bell')
  const dest = addPart(other)
  const fx = pasteInsert(other, forStroke(copyInsert(p, split), 'B'), dest)
  const inputs = dest.sources.slice(1)
  assert.equal(inputs.length, 3)
  assert.equal(other.mods.length, 1)
  assert.equal(dest.wires.length, 2)
  const [driver] = inputs.filter((m) => wiresFrom(dest, m).length === 2)
  for (const lane of fx.lanes) {
    const receiver = inputs.find((m) => m.id === lane.fx[0].driver)
    const wire = wireBetween(dest, driver, receiver)
    assert.equal(incoming(other, wire.id, 'depth').length, 1)
  }
  validate(other)
})
