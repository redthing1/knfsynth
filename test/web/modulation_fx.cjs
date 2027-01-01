'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { documents } = require('./setup.cjs')
const { audioLinks, limits, modEffects } = require('../../src/knf/patch/catalog.js')
const { available } = require('../../src/editor/model/assignment.js')
const { publish } = require('../../src/editor/model/automation.js')
const { branch } = require('../../src/editor/model/branch.js')
const { chain } = require('../../src/editor/model/chain.js')
const { changes } = require('../../src/editor/model/changes.js')
const {
  filterInputChoice,
  insertChoice,
  insertOptions,
  moveChoice,
  pasteChoice
} = require('../../src/editor/model/choices.js')
const {
  addPad,
  addPart,
  addSource,
  insert,
  remove,
  replace,
  route
} = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { groups } = require('../../src/editor/model/groups.js')
const { describe } = require('../../src/editor/model/library.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { addWire } = require('../../src/editor/model/oscillators.js')
const { copy, incoming, lookup, read, write } = require('../../src/editor/model/patch.js')
const { forStroke } = require('../../src/editor/model/selection.js')
const { Session } = require('../../src/editor/model/session.js')
const {
  copyInsert,
  copySource,
  pasteInsert,
  pasteSource
} = require('../../src/editor/model/transfer.js')
const { effectCandidates, sourceCandidates } = require('../../src/editor/library/collection.js')

test('Preview, insert and move point to one modulation path. Sync follows the raw source', () => {
  const p = build('Inputs', 'Drum')
  const pad = addPad(p, 'Rim', 45)
  const part = addPart(p, 'osc', 'Rim', pad.id)
  const input = addSource(p, part, 'table', { level: 0 })
  const sync = audioLinks.findIndex((m) => m.id === 'sync')
  const wire = addWire(p, part, input, part.sources[0], { link: sync })
  write(p, wire, 'link', 0, pad.id + 'B')
  insert(p, part, 'filter')
  const s = new Session(p)
  s.select(pad.id, 'B')
  const [b] = s.group
  const source = b.sources[1]
  const [filter] = b.fx
  const current = { owner: b, index: 1 }
  const audio = b.sources.map((owner) => ({ owner, index: 0 }))
  assert.deepEqual(chain.movePaths(s.p, filter), [current, ...audio])
  const path = chain.movePaths(s.p, filter, undefined, s.local).find((m) => m.source)
  assert.deepEqual(path, { owner: b, source })
  assert.deepEqual(chain.orderAt(s.p, path), [])
  assert.deepEqual(insertOptions(b, 1, source), modEffects)

  const choice = insertChoice(s, b, 'drive', path)
  const heard = choice.hear()
  assert.deepEqual(s.p, p)
  const drive = choice.commit()
  assert.deepEqual(s.p, heard.patch)
  assert.equal(s.owners.get(drive.id), b)
  assert.equal(read(s.p, drive, 'on', pad.id + 'A'), 0)
  assert.equal(s.val(drive, 'on'), 1)
  const before = copy(s.p)
  s.update(drive, 'mix', 63)
  assert.deepEqual(changes(before, s.p), [{ id: drive.id, key: 'mix', scope: s.local, value: 63 }])

  const move = moveChoice(s, filter, { ...path, index: 0 })
  const preview = move.hear()
  assert.equal(move.commit(), filter)
  assert.deepEqual(s.p, preview.patch)
  assert.deepEqual(chain.orderAt(s.p, path), [filter, drive])
  const at = chain.locate(s.p, filter)
  assert.equal(at.owner, b)
  assert.equal(at.source, source)
  assert.equal(at.index, 0)
  assert.equal(available(s, filter, 'fm'), false)
  assert.throws(() => filterInputChoice(s, filter, source))
  const choices = chain.movePaths(s.p, filter)
  const [out] = choices
  assert.deepEqual(
    choices.find((m) => m.source),
    { ...path, index: 0 }
  )
  assert.equal(out.owner, b)
  moveChoice(s, filter, out).commit()
  assert.deepEqual(b.fx, [filter])
  assert.equal(available(s, filter, 'fm'), true)
  moveChoice(s, drive, out).commit()
  assert.equal(source.modFx, undefined)
  s.undo()
  assert.equal(s.byId.get(source.id).modFx[0].id, drive.id)
})

test('A source owns its inserts across model changes. Their settings move with a borrowed filter', () => {
  const p = build('Taps', 'Drum')
  const pad = addPad(p, 'Hat', 42)
  const part = addPart(p, 'osc', 'Top', pad.id)
  const input = addSource(p, part, 'osc', {}, part.sources[0])
  const filter = insert(p, part, 'edge', { driver: input.id, fm: 13 })
  const tone = insert(p, input, 'filter')
  const link = route(p, 'velocity', tone, 'cut', 6)
  write(p, tone, 'cut', 715, pad.id + 'B')
  write(p, link, 'amount', -2, pad.id + 'B')
  replace(p, tone, 'drive')
  replace(p, input, 'noise')
  assert.deepEqual(chain.modTargets(p, part, input), [filter])
  assert.equal(input.variants.osc.modFx, undefined)
  assert.equal(input.modFx[0], tone)
  replace(p, input, 'osc')
  assert.deepEqual(chain.modTargets(p, part, input), [...part.wires, filter])
  assert.deepEqual(media.open(media.pack(p)).patch, p)

  const dest = build('Copy')
  const b = addPart(dest)
  const fx = pasteInsert(dest, forStroke(copyInsert(p, filter), 'B'), b)
  const driver = lookup(dest, fx.driver)
  const [stage] = driver.modFx
  assert.equal(driver.level, 0)
  replace(dest, stage, 'filter')
  assert.equal(stage.cut, 715)
  assert.equal(incoming(dest, stage.id, 'cut')[0].amount, -2)
  const direct = addPart(dest)
  const copy = pasteSource(dest, copySource(dest, b, driver), direct)
  assert.ok(copy.node.level > 0)
  remove(dest, direct)
  publish(dest, stage, 1, 'cut')
  validate(dest)
  remove(dest, driver)
  assert.equal(fx.driver, undefined)
  assert.equal(dest.automation, undefined)
  assert.deepEqual(dest.links, [])
  validate(dest)
})

test('Borrowing or separating a carrier takes the whole upstream path with fresh IDs', () => {
  const p = build('Split')
  const b = addPart(p, 'wave')
  const [root] = b.sources
  const driver = addSource(p, b, 'osc', {}, root)
  const fx = insert(p, driver, 'sweep')
  route(p, 'velocity', fx, 'cut', 7)
  const origins = {}
  const high = branch.split(p, b, root, origins)
  const copied = lookup(p, b.wires.find((w) => w.to === high.id).from)
  assert.equal(origins[copied.modFx[0].id], fx.id)
  assert.notEqual(copied.modFx[0].name, fx.name)
  const split = branch.separate(p, b, high)
  assert.equal(chain.locate(p, copied.modFx[0]).part, split)

  const bundle = copySource(p, b, root)
  const pasted = pasteSource(p, bundle, split)
  const [stage] = pasted.sources[1].modFx
  assert.notEqual(stage.id, fx.id)
  assert.equal(incoming(p, stage.id, 'cut')[0].amount, 7)
  validate(p)
})

test('The library counts driver inserts against the receiving part and offers serial effects only', () => {
  const p = build('Borrow')
  const b = addPart(p)
  const input = addSource(p, b, 'osc', {}, b.sources[0])
  const drive = insert(p, input, 'drive')
  const filter = insert(p, b, 'filter', { driver: input.id })
  insert(p, b, 'shifter')
  const entries = [describe({ patch: p })]
  const dest = build('Slots')
  const part = addPart(dest)
  const source = part.sources[0]
  for (let i = 1; i < limits.chain; i++) insert(dest, source, 'drive')
  const rows = effectCandidates(entries, dest, part, 0, source)[0].rows[0]
  assert.deepEqual(
    rows.map((m) => m.id),
    [drive.id]
  )
  assert.ok(rows[0].detail.includes(input.name))
  assert.equal(
    effectCandidates(entries, dest, part)[0].rows[0].some((m) => m.id === filter.id),
    false
  )
  assert.equal(sourceCandidates(entries, part)[0].rows[0].length, 2)
  const s = new Session(dest)
  const [owner] = s.group
  const paste = pasteChoice(s, owner, copyInsert(p, drive), { source: owner.sources[0] })
  const preview = paste.hear()
  paste.commit()
  assert.deepEqual(s.p, preview.patch)
  assert.equal(chain.freeSlots(s.p, owner), 0)
  assert.deepEqual(sourceCandidates(entries, owner), [])
  assert.equal(groups.canAdd(owner), false)
  assert.throws(() => pasteInsert(s.p, copyInsert(p, filter), owner))
  insert(s.p, owner, 'filter')
  assert.throws(() => documents.check(s.p))
})

test('An insert on a modulation outlet cannot close a loop, even through a parked model', () => {
  const p = build('Serial')
  const b = addPart(p)
  const [source] = b.sources
  const fx = insert(p, source, 'filter')
  const driven = insert(p, b, 'sweep', { driver: source.id })
  replace(p, driven, 'drive')
  assert.equal(chain.fits(p, b, driven, { from: b, source }), false)
  assert.throws(() => chain.move(p, driven, source.modFx))
  assert.throws(() => replace(p, fx, 'shifter'))
  assert.throws(() => chain.split(p, fx))
  validate(p)
  source.modFx.push(b.fx.pop())
  assert.throws(() => documents.check(p))
  source.modFx.pop()
  fx.driver = source.id
  assert.throws(() => documents.check(p))
  delete fx.driver
  fx.fx = []
  assert.throws(() => documents.check(p))
})
