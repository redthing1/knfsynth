'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { addPart, insert } = require('../../src/editor/model/compose.js')
const { address, read } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const {
  StrokeFocus,
  strokeCommands,
  strokeGroups,
  strokeValue
} = require('../../src/editor/model/stroke_compare.js')
const { copyParts } = require('../../src/editor/model/transfer.js')

const patch = (key) => library.get(key).open().patch
const pair = (s, m, key) => ['A', 'B'].map((side) => strokeValue(s, m, key, s.pad + side))

test('each pad keeps its last control through playback, restoring shared values and undo', () => {
  const s = new Session(patch('metro'))
  const pad = s.padData
  const focus = new StrokeFocus()
  const { node: amp, key } = focus.current(s)
  assert.equal(key, 'd')
  const [hit] = s.p.seq.events.filter((e) => e.pad === pad.id)
  hit.alt = true
  s.select(pad.id, 'A')
  focus.select(s, amp, 'pitch')
  s.param(amp, 'pitch').set(4)
  s.select(pad.id)
  s.param(amp, 'pitch').set(-2)
  assert.deepEqual(pair(s, amp, 'pitch'), ['4 st', '1.5 st'])

  s.select(s.p.pads[1].id)
  const other = focus.current(s)
  assert.equal(s.padFor(other.node).id, s.pad)
  assert.equal(focus.select(s, amp, 'pitch'), false)
  s.select(pad.id, 'A')
  s.clearLocal(amp, 'pitch')
  assert.deepEqual(pair(s, amp, 'pitch'), ['-2 st', '1.5 st'])
  s.undo()
  const next = focus.current(s)
  assert.equal(next.node, s.byId.get(amp.id))
  assert.equal(next.key, 'pitch')
  assert.deepEqual(pair(s, next.node, next.key), ['4 st', '1.5 st'])
  assert.equal(s.scope, 'A')
  assert.ok(s.eventFor(hit.id).alt)
})

test('the comparison remembers the last field of each layer on the same pad', () => {
  const s = new Session(patch('bloodMoon'))
  const pad = s.p.pads.find((d) => d.name === 'Snare')
  s.select(pad.id, 'B')
  const [head, , wires] = s.group
  const focus = new StrokeFocus()
  s.rememberEditor(head.amp.id)
  focus.select(s, head.amp, 'pitch')
  s.rememberEditor(wires.sources[0].id)
  assert.deepEqual(focus.current(s), { node: wires.amp, key: 'd' })
  focus.select(s, wires.amp, 'length')
  s.rememberEditor(head.amp.id)
  assert.deepEqual(focus.current(s), { node: head.amp, key: 'pitch' })
  s.select(pad.id, 'A')
  s.rememberEditor(wires.fx[0].id)
  assert.deepEqual(focus.current(s), { node: wires.amp, key: 'length' })
})

test('the comparison follows parts and restores just one setting from Shared', () => {
  const s = new Session(patch('bloodMoon'))
  const pad = s.p.pads.find((d) => d.name === 'Snare')
  s.select(pad.id)
  const groups = strokeGroups(s, pad)
  assert.deepEqual(
    groups.map((g) => g.part.name),
    ['Head', 'Slap', 'Wires', 'Gate']
  )
  const { node } = groups[0]
  const count = () => strokeGroups(s, pad).flatMap((g) => g.fields).length
  assert.equal(count(), 15)
  assert.deepEqual(pair(s, node, 'd'), ['118 ms', '72.9 ms'])

  s.clearLocal(node, 'd', pad.id + 'B')
  assert.equal(s.local, '')
  assert.equal(count(), 14)
  assert.deepEqual(pair(s, node, 'd'), ['118 ms', '118 ms'])
  s.undo()
  assert.equal(count(), 15)
})

test('routes appear once, under the part they change', () => {
  const s = new Session(patch('rebound'))
  const pad = s.p.pads.find((d) => d.name === 'Snare')
  const routes = strokeGroups(s, pad).filter((g) => g.node.kind === 'route')
  assert.equal(routes.length, 2)
  for (const { part, node, fields } of routes) {
    assert.equal(part, s.owners.get(node.to))
    assert.equal(fields[0].key, 'amount')
  }
})

test('a part borrowed into one stroke can play on both with one undoable edit', () => {
  const s = new Session(patch('emptyKit'))
  s.select(s.pad, 'B')
  const p = patch('tumbler')
  const part = s.pasteParts(copyParts(p, [p.parts[0]], 'A'))
  assert.deepEqual(pair(s, part, 'on'), ['Off', 'On'])
  const [command, restore] = strokeCommands(s, part, 'on', s.local)
  assert.equal(restore.name, 'Restore Rim to shared')
  assert.equal(restore.hint, 'Off')
  assert.equal(command.name, 'Use Rim for both')
  assert.equal(command.hint, 'On')
  command.action()
  assert.equal(s.scope, 'B')
  assert.equal(part.on, 1)
  assert.deepEqual(strokeGroups(s, s.padData), [])

  s.undo()
  const restored = s.byId.get(part.id)
  assert.deepEqual(pair(s, restored, 'on'), ['Off', 'On'])
  const [inherited] = strokeCommands(s, restored, 'on', s.pad + 'A')
  assert.equal(inherited.name, 'Use Head for both')
  assert.equal(inherited.hint, 'Off')
  s.undo(true)
  assert.deepEqual(pair(s, s.byId.get(part.id), 'on'), ['On', 'On'])
})

test('promoting a drawing uses the latest stroke and leaves other overrides alone', () => {
  const s = new Session(patch('tumbler'))
  const stick = s.group[0].sources[0]
  assert.deepEqual(pair(s, stick, 'contacts'), ['3 · 198 ms', '5 · 405 ms'])
  s.select(s.pad, 'A')
  s.reshape(stick, (hits) => hits.pop())
  const [share] = strokeCommands(s, stick, 'contacts', s.pad + 'B')
  const roll = read(s.p, stick, 'contacts', s.pad + 'B')
  share.action()
  assert.equal(s.scope, 'A')
  assert.deepEqual(stick.contacts, roll)
  assert.deepEqual(pair(s, stick, 'contacts'), ['5 · 405 ms', '5 · 405 ms'])
  assert.deepEqual(pair(s, s.group[0].amp, 'level'), ['0.9 dB', '5.5 dB'])
  s.undo()
  assert.equal(s.val(s.byId.get(stick.id), 'contacts').length, 2)
})

test('a stroke can run in beats while the other uses milliseconds', () => {
  const p = patch('emptyKit')
  const pad = p.pads[0].id
  const [table] = addPart(p, 'table', 'Table', pad).sources
  p.local[pad + 'B'] = { [address(table, 'sync')]: 1, [address(table, 'time')]: 500 }
  const s = new Session(p)
  for (const side of ['A', 'B']) {
    s.select(pad, side)
    assert.deepEqual(pair(s, s.byId.get(table.id), 'time'), ['1.2 s', '1/4'])
  }
})

test('a nested input names the ports of each stroke’s own splitter', () => {
  const p = patch('emptyKit')
  const split = insert(p, p.parts[0], 'parallel', { type: 1 })
  const [lane] = split.lanes
  lane.input = 1
  p.local[p.pads[0].id + 'B'] = { [address(split, 'type')]: 4, [address(lane, 'input')]: 2 }
  const s = new Session(p)
  const [stage, branch] = strokeGroups(s, s.padData)
  assert.deepEqual(pair(s, stage.node, 'type'), ['Bands', 'Cycles'])
  assert.deepEqual(pair(s, branch.node, 'input'), ['Low', 'Rest'])
})

test('a shared range must fit the opposite edge of each stroke', () => {
  const p = patch('emptyKit')
  const b = p.parts[0]
  b.velLow = 80
  p.local[b.pad + 'B'] = { [address(b, 'velLow')]: 2, [address(b, 'velHigh')]: 40 }
  const s = new Session(p)
  const part = s.group[0]
  const options = (key) => strokeCommands(s, part, key, s.pad + 'B')
  assert.equal(options('velHigh').length, 1)
  assert.equal(options('velHigh')[0].name, 'Restore Rim to shared')
  options('velLow')[0].action()
  options('velHigh')[0].action()
  assert.deepEqual([part.velLow, part.velHigh], [2, 40])
})
