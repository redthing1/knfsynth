'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
require('./setup.cjs')
const { audioLinks, modStop } = require('../../src/knf/patch/catalog.js')
const { branch } = require('../../src/editor/model/branch.js')
const { chain } = require('../../src/editor/model/chain.js')
const { changes } = require('../../src/editor/model/changes.js')
const {
  extensionChoice,
  feedChoice,
  filterInputChoice,
  insertChoice,
  modTapChoice,
  moveToGap
} = require('../../src/editor/model/choices.js')
const {
  addPad,
  addPart,
  addSource,
  insert,
  remove,
  replace
} = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { addWire } = require('../../src/editor/model/oscillators.js')
const { lookup, write } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const {
  copyInsert,
  copySource,
  pasteInsert,
  pasteSource
} = require('../../src/editor/model/transfer.js')

function inputs(kit = false) {
  const p = build('Taps', kit ? 'Drum' : 'Voice')
  const pad = kit ? addPad(p, 'Rim', 46) : null
  const part = addPart(p, 'wave', 'Carrier', pad?.id)
  const driver = addSource(p, part, 'osc', {}, part.sources[0])
  const drive = insert(p, driver, 'drive')
  const filter = insert(p, part, 'filter', { driver: driver.id, fm: 12 })
  return { p, part, driver, drive, filter, wire: part.wires[0] }
}

test('Raw, a pinned last stage and a moving end stay distinct on one shared driver', () => {
  const { p, part, driver, wire } = inputs(true)
  const other = addSource(p, part, 'pulse')
  addWire(p, part, driver, other)
  write(
    p,
    wire,
    'link',
    audioLinks.findIndex((m) => m.clock),
    part.pad + 'B'
  )
  const s = new Session(p)
  const [b] = s.group
  const source = b.sources[1]
  const [pinned, end] = b.wires
  const [raw] = b.fx
  const [stage] = source.modFx
  const taps = chain.modTaps(source)
  assert.deepEqual(
    taps.map(({ tap }) => modStop(source, tap)),
    [0, 1, -1]
  )
  assert.equal(taps[1].stage, stage)
  assert.throws(() => modTapChoice(s, pinned, raw.id))

  const pick = modTapChoice(s, pinned, stage.id)
  const trial = pick.hear()
  assert.equal(pinned.modTap, undefined)
  assert.equal(changes(p, trial.patch), null)
  assert.equal(pick.commit(), pinned)
  assert.deepEqual(s.p, trial.patch)
  modTapChoice(s, raw, '').commit()
  const last = insertChoice(s, b, 'eq', { source }).commit()
  assert.deepEqual(chain.modPrefix(s.p, source, raw), [])
  assert.deepEqual(chain.modPrefix(s.p, source, pinned), [stage])
  assert.deepEqual(chain.modPrefix(s.p, source, end), [stage, last])
  assert.equal(chain.modCount(s.p, source, pinned, part.pad + 'B'), 0)
  assert.equal(chain.modCount(s.p, source, pinned, part.pad + 'A'), 1)
  assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)

  modTapChoice(s, pinned, undefined).commit()
  assert.equal(Object.hasOwn(pinned, 'modTap'), false)
  assert.equal(chain.modCount(s.p, source, pinned), 2)
  s.undo()
  assert.equal(s.byId.get(pinned.id).modTap, stage.id)
  s.undo(true)
  assert.equal(s.byId.get(pinned.id).modTap, undefined)
})

test('appending at the selected tap extends only that connection through the new stage', () => {
  const s = new Session(inputs().p)
  const [b] = s.group
  const source = b.sources[1]
  const [pin] = b.wires
  const [filter] = b.fx
  const [last] = source.modFx
  const place = { owner: b, source, pin }
  modTapChoice(s, pin, '').commit()
  modTapChoice(s, filter, '').commit()
  assert.deepEqual(chain.orderAt(s.p, place), [])

  const add = insertChoice(s, b, 'eq', place)
  const trial = add.hear()
  assert.equal(pin.modTap, '')
  const eq = add.commit()
  assert.deepEqual(s.p, trial.patch)
  assert.equal(pin.modTap, eq.id)
  assert.equal(filter.modTap, '')
  assert.deepEqual(source.modFx, [eq, last])
  assert.deepEqual(chain.orderAt(s.p, place), [eq])

  modTapChoice(s, filter, last.id).commit()
  const lead = insertChoice(s, b, 'drive', { ...place, index: 0 }).commit()
  assert.equal(pin.modTap, eq.id)
  const sweep = insertChoice(s, b, 'filter', place).commit()
  assert.deepEqual(chain.orderAt(s.p, place), [lead, eq, sweep])
  assert.deepEqual(chain.modPrefix(s.p, source, filter), [lead, eq, sweep, last])
  validate(s.p)
})

test('Dropping into a pinned modulation path auditions the same receiver as the move', () => {
  const s = new Session(inputs().p)
  const [owner] = s.group
  const source = owner.sources[1]
  const [pin] = owner.wires
  const [filter] = owner.fx
  const [tail] = source.modFx
  const moved = insertChoice(s, owner, 'eq').commit()
  modTapChoice(s, pin, '').commit()
  modTapChoice(s, filter, '').commit()
  const drop = moveToGap(s, moved, { owner, source, pin, index: 0 })
  const preview = drop.hear()
  assert.equal(pin.modTap, '')
  assert.equal(preview.patch.parts[0].wires[0].modTap, moved.id)
  assert.equal(drop.commit(), moved)
  assert.deepEqual(source.modFx, [moved, tail])
  assert.equal(filter.modTap, '')
  assert.deepEqual(s.p, preview.patch)
})

test('A tap follows a stage across an exchange and reorder, then falls back to its input', () => {
  const { p, part, driver, drive, wire, filter } = inputs()
  const first = insert(p, driver, 'eq')
  wire.modTap = filter.modTap = drive.id
  replace(p, drive, 'rise')
  replace(p, filter, 'sweep')
  chain.move(p, first, driver, 0)
  assert.deepEqual(chain.modPrefix(p, driver, wire), [first, drive])
  assert.equal(filter.modTap, drive.id)

  // neither dormant consumer is returned by the live diagram.
  replace(p, filter, 'drive')
  replace(p, driver, 'noise')
  assert.deepEqual(chain.modTargets(p, part, driver), [])
  chain.move(p, drive, part.fx)
  assert.equal(wire.modTap, first.id)
  assert.equal(filter.variants.sweep.modTap, first.id)
  validate(p)
  remove(p, first)
  replace(p, driver, 'osc')
  replace(p, filter, 'edge')
  assert.equal(wire.modTap, '')
  assert.equal(filter.modTap, '')
  insert(p, driver, 'filter')
  assert.deepEqual(chain.modPrefix(p, driver, filter), [])
  remove(p, driver)
  assert.equal(filter.driver, undefined)
  assert.equal(filter.modTap, undefined)
  validate(p)
})

test('Repatching the receiver keeps its tap. A different driver starts at the end', () => {
  const { p, part, drive, filter, wire } = inputs()
  wire.modTap = filter.modTap = drive.id
  addSource(p, part, 'table')
  const s = new Session(p)
  const [b] = s.group
  const [root, source, next] = b.sources
  const [plug] = b.wires
  const [input] = b.fx
  feedChoice(s, source, null, { move: plug }).commit()
  assert.equal(plug.modTap, drive.id)
  feedChoice(s, source, next, { mode: 1, move: plug }).commit()
  assert.equal(plug.modTap, drive.id)
  feedChoice(s, root, next, { mode: 1, move: plug }).commit()
  assert.equal(plug.modTap, undefined)
  modTapChoice(s, plug, '').commit()
  extensionChoice(s, b, next, 'osc', { input: true, mode: 1, move: plug }).commit()
  assert.equal(plug.modTap, undefined)
  filterInputChoice(s, input, source).commit()
  assert.equal(input.modTap, drive.id)
  filterInputChoice(s, input, next).commit()
  assert.equal(input.modTap, undefined)
  modTapChoice(s, input, '').commit()
  filterInputChoice(s, input, null).commit()
  assert.equal(input.modTap, undefined)
})

test('Borrowed sources, parked filters and split bands remap the tap to their own driver', () => {
  const { p, part, driver, drive, wire, filter } = inputs()
  wire.modTap = filter.modTap = drive.id
  const copy = pasteSource(p, copySource(p, part, driver), part, part.sources[0], 1)
  assert.equal(copy.wires[0].modTap, copy.node.modFx[0].id)
  replace(p, filter, 'drive')
  const other = addPart(p)
  const fx = pasteInsert(p, copyInsert(p, filter), other)
  replace(p, fx, 'sweep')
  assert.equal(fx.modTap, lookup(p, fx.driver).modFx[0].id)
  assert.notEqual(fx.modTap, drive.id)
  const high = branch.split(p, part, part.sources[0])
  const split = branch.separate(p, part, high)
  assert.equal(split.wires.length, 2)
  for (const plug of split.wires) assert.equal(plug.modTap, lookup(p, plug.from).modFx[0].id)
  validate(p)
})
