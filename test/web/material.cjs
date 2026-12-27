'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { Session } = require('../../src/editor/model/session.js')
const { media } = require('../../src/editor/model/material.js')
const { limits } = require('../../src/knf/patch/catalog.js')
const { fileAccess } = require('../../src/host/files.js')

const patch = (key) => library.get(key).open().patch
const size = (file) => Buffer.byteLength(JSON.stringify(file))

function budget(t, bytes) {
  const initial = limits.fileBytes
  limits.fileBytes = bytes
  t.after(() => (limits.fileBytes = initial))
}

test('a pair shares recording bytes and refuses an oversized replacement before changing sides', (t) => {
  const held = patch('hold')
  const kit = patch('heelToe')
  const first = new Session(held)
  const limit = size(media.snapshot(first))
  assert.ok(size(media.pack(kit)) < limit)
  budget(t, limit)
  const s = new Session(held)
  assert.equal(size(media.snapshot(s)), limit)
  s.compare(1)
  const state = s.state
  assert.throws(() => s.useSound(kit), /too large/)
  assert.equal(s.state, state)
  assert.equal(s.active, 1)
  assert.equal(s.state.past.length, 0)
  assert.throws(() => new Session(held, undefined, kit), /too large/)
})

test('undo keeps the history entry when the other side now needs the space', (t) => {
  const s = new Session(patch('hold'))
  s.useSound(patch('kit'))
  budget(t, size(media.snapshot(s)))
  s.compare(1)
  s.useSound(patch('heelToe'))
  s.compare(0)
  assert.throws(() => s.undo(), /too large/)
  assert.equal(s.p.name, 'Back room')
  assert.equal(s.state.past.length, 1)
  assert.equal(s.state.future.length, 0)
  s.compare(1)
  s.undo()
  s.compare(0)
  s.undo()
  assert.equal(s.p.name, 'Cross stick')
})

test('a portable file that fits compactly can be saved without losing material', (t) => {
  const file = media.pack(patch('hold'))
  const limit = size(file)
  budget(t, limit)
  let written
  const access = fileAccess((name, data) => (written = data))
  access.save(file, 'Kit')
  assert.equal(Buffer.byteLength(written), limit)
  assert.deepEqual(JSON.parse(written), file)
  limits.fileBytes--
  assert.throws(() => access.save(file, 'Kit'), /too large/)
})

test('a recording replacement is checked before either the player or undo sees it', (t) => {
  const events = []
  const s = new Session(patch('hold'), (kind, change) => events.push({ kind, change }))
  const before = size(media.snapshot(s))
  budget(t, before)
  const fresh = patch('heelToe')
    .parts.flatMap((b) => b.sources)
    .find((m) => m.kind === 'take')
  const source = s.p.parts[1].sources[0]
  assert.equal(source.kind, 'take')

  assert.throws(
    () => s.edit('New take', () => s.reshape(source, (asset) => (asset.id = fresh.asset.id))),
    /too large/
  )
  assert.equal(size(media.snapshot(s)), before)
  assert.equal(s.state.past.length, 0)
  assert.ok(events.every((e) => e.kind === 'structure' && e.change.edits.length === 0))
})
