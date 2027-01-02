'use strict'
const { insert } = require('../../src/editor/model/chain.js')

const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const {
  connectionChoice,
  listenRoute,
  listenInputs,
  feedChoice,
  sourceChoice,
  modulationChoice
} = require('../../src/editor/model/choices.js')
const { addMod, addPart, copyResponse, route, uid } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { media } = require('../../src/editor/model/material.js')
const { copy, read } = require('../../src/editor/model/patch.js')
const { wireBetween } = require('../../src/editor/model/oscillators.js')
const { Session } = require('../../src/editor/model/session.js')
const { controlPath, controlJoins } = require('../../src/editor/model/control_path.js')

test('Edit a hit through Strength and Steps from either connection', () => {
  const p = build('Hit')
  const [hand] = addPart(p, 'contact', 'Stick').sources
  const [ring] = addPart(p, 'osc', 'Bell').sources
  const force = addMod(p, 'hold', 'Force', { clock: 3, input: 1, triggerFrom: hand.id })
  const steps = addMod(p, 'steps')
  const input = route(p, force, steps, 'level', 100, 'velocity')
  const tune = route(p, steps, ring, 'pitch', 12)
  route(p, force, ring, 'level', 90)
  const s = new Session(p)
  const path = controlPath(s, tune)
  assert.deepEqual(controlPath(s, input), path)
  assert.equal(path.source.id, hand.id)
  assert.equal(path.target.id, ring.id)
  assert.deepEqual(path.links, new Set([input.id, tune.id]))
  assert.deepEqual(controlJoins(s, path, [hand.id, force.id, steps.id, ring.id]), ['→', '→', '→'])
  assert.ok(path.paths.includes(hand.id + '.stretch'))
  assert.ok(path.paths.includes(ring.id + '.pitch'))
})

test('Stop at a fork and keep a second movement on a depth control', () => {
  const p = build('Depth')
  const [tone] = addPart(p, 'osc', 'Tone').sources
  const input = addMod(p, 'macro')
  const scale = addMod(p, 'lfo')
  const steps = addMod(p, 'steps')
  const feed = route(p, input, steps, 'level', 100)
  route(p, steps, tone, 'level', 80)
  const tune = route(p, steps, tone, 'pitch', 12, scale)
  const s = new Session(p)
  assert.equal(controlPath(s, feed).target.id, steps.id)
  const path = controlPath(s, tune)
  assert.deepEqual(controlJoins(s, path, [input.id, steps.id, scale.id, tone.id]), ['→', '×', '→'])
  assert.ok(path.paths.includes(input.id + '.value'))
  assert.ok(path.paths.includes(scale.id + '.on'))
  assert.deepEqual(path.links, new Set([feed.id, tune.id]))
})

test('A shared hand plays two factors without inventing a connection between hands', () => {
  const p = build('Brush')
  const [hand] = addPart(p, 'dust').sources
  const [other] = addPart(p, 'contact').sources
  const [tone] = addPart(p, 'osc').sources
  const edge = addMod(p, 'hold', 'Edge', { clock: 3, triggerFrom: hand.id })
  const force = addMod(p, 'hold', 'Force', { clock: 3, input: 1, triggerFrom: hand.id })
  const link = route(p, edge, tone, 'level', 80, force)
  const s = new Session(p)
  const path = controlPath(s, link)
  const ids = [hand.id, edge.id, force.id, tone.id]
  assert.deepEqual(controlJoins(s, path, ids), ['→', '×', '→'])
  s.byId.get(force.id).triggerFrom = other.id
  ids.splice(2, 0, other.id)
  assert.deepEqual(controlJoins(s, controlPath(s, link), ids), ['→', '', '→', '→'])
})

test('adding movement at a destination creates one undoable, stroke-specific assignment', () => {
  const s = new Session(library.get('emptyKit').open().patch)
  const before = copy(s.p)
  s.select(s.pad, 'B')
  const where = s.group[0].amp
  const link = s.addModulation('contour', where.id, 'level')

  assert.equal(s.byId.get(link.from).kind, 'contour')
  assert.equal(s.connection(link.from, where.id, 'level'), link)
  assert.equal(s.val(link, 'on'), 1)
  s.select(s.pad, 'A')
  assert.equal(s.val(link, 'on'), 0)
  s.undo()
  assert.deepEqual(s.p, before)
  s.undo(true)
  assert.equal(s.p.mods.length, before.mods.length + 1)
  assert.equal(s.connection(link.from, where.id, 'level').id, link.id)

  const after = copy(s.p)
  assert.throws(() => s.addModulation('env', where.id, 'unknown'), /no modulation input/)
  assert.deepEqual(s.p, after)
})

test('listen at several depths before connecting a movement to one stroke', () => {
  const s = new Session(library.get('emptyKit').open().patch)
  s.select(s.pad, 'B')
  const amp = s.group[0].amp
  const before = copy(s.p)
  const trial = (kind, amount) => modulationChoice(s, kind, amp.id, 'level', amount)
  const follower = trial('follower', -2).hear()
  assert.equal(follower.patch.mods.at(-1).listen, s.group[0].id)
  assert.equal(follower.parts[0].id, s.group[0].id)
  assert.equal(follower.scope, 'B')
  const slow = trial('lfo', 6.2)
  const heard = slow.hear()
  assert.deepEqual(s.p, before)
  assert.equal(s.hasHistory, false)
  const link = slow.commit()
  assert.deepEqual(s.p, heard.patch)
  assert.equal(s.val(link, 'amount'), 6.2)
  assert.equal(s.val(link, 'on'), 1)
  s.select(s.pad, 'A')
  assert.equal(s.val(link, 'on'), 0)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('hearing one input changes only that control on the selected stroke', () => {
  const p = library.get('emptyKit').open().patch
  const part = p.parts[0]
  const quiet = route(p, 'pressure', part.amp, 'level', -8, '', { on: 0 })
  const other = route(p, 'key', part.amp, 'level', 3)
  const release = route(p, 'key', part.amp, 'r', 40)
  const s = new Session(p)
  s.select(part.pad, 'B')
  const before = copy(s.p)
  const heard = listenRoute(s, quiet)
  const enabled = (stroke) =>
    heard.patch.links.map((l) => read(heard.patch, l, 'on', part.pad + stroke))
  assert.deepEqual(enabled('A'), [0, 1, 1])
  assert.deepEqual(enabled('B'), [1, 0, 1])
  assert.equal(heard.scope, 'B')
  assert.equal(heard.parts[0].id, part.id)
  assert.deepEqual(heard.patch.links, [quiet, other, release])
  assert.deepEqual(s.p, before)
  assert.equal(s.hasHistory, false)
})

test('Full and Base keep the same pad and leave other controls and strokes intact', () => {
  const p = library.get('emptyKit').open().patch
  const part = p.parts[0]
  const level = route(p, 'pressure', part.amp, 'level', -8)
  route(p, 'key', part.amp, 'level', 3)
  route(p, 'key', part.amp, 'r', 40)
  const s = new Session(p)
  s.select(part.pad, 'B')
  const before = copy(s.p)
  const base = listenInputs(s, level, 'base')
  const full = listenInputs(s, level, 'full')
  assert.equal(base.pad.id, full.pad.id)
  assert.equal(base.scope, 'B')
  const enabled = (stroke) =>
    base.patch.links.map((l) => read(base.patch, l, 'on', part.pad + stroke))
  assert.deepEqual(enabled('A'), [1, 1, 1])
  assert.deepEqual(enabled('B'), [0, 0, 1])
  assert.deepEqual(full.patch, before)
  assert.deepEqual(s.p, before)
  assert.equal(s.hasHistory, false)
})

test('hearing one destination leaves its inputs and the unscaled motion elsewhere', () => {
  const p = build('Three paths')
  const b = addPart(p, 'osc', 'Tone')
  const env = addMod(p, 'env')
  const input = route(p, 'pressure', env, 'a', 22)
  const level = route(p, 'pressure', b.amp, 'level', 3, env)
  const release = route(p, 'pressure', b.amp, 'r', 42)
  const pitch = route(p, 'wheel', b.sources[0], 'pitch', 1, 'pressure')
  const s = new Session(p)
  const only = (l) => listenRoute(s, l, 'pressure').patch.links
  assert.deepEqual(only(level), [input, level, { ...release, on: 0 }, { ...pitch, viaAmount: 0 }])
  assert.deepEqual(only(pitch), [
    { ...input, on: 0 },
    { ...level, on: 0 },
    { ...release, on: 0 },
    pitch
  ])
  assert.deepEqual(s.p, p)
  assert.equal(s.hasHistory, false)
})

test('full, without and single destinations sound distinct without editing the shared envelope', () => {
  const s = new Session(library.get('sunroom').open().patch)
  const before = copy(s.p)
  const strike = s.p.mods.find((m) => m.name === 'Strike')
  const links = s.p.links.filter((l) => l.from === strike.id)
  const trial = (link, mode) => listenRoute(s, link, strike.id, mode).patch
  const full = trial(links[0], 'full')
  const without = trial(links[0], 'base')
  assert.deepEqual(full, before)
  for (const l of before.links) {
    const heard = without.links.find((other) => other.id === l.id)
    assert.deepEqual(heard, l.from === strike.id ? { ...l, on: 0 } : l)
  }
  const patches = [full, without, ...links.map((l) => trial(l, 'only'))]
  const hits = patches.map((p) => play(p)(9600).samples)
  for (const [i, hit] of hits.entries()) {
    for (const other of hits.slice(i + 1)) assert.ok(difference(hit, other) > 1e-4)
  }
  assert.deepEqual(s.p, before)
  assert.equal(s.hasHistory, false)
})

test('removing a controller from a stroke leaves the underlying envelope and other stroke alone', () => {
  const p = library.get('emptyKit').open().patch
  const part = p.parts[0]
  const env = addMod(p, 'env')
  const scaled = route(p, env, part.amp, 'level', -8, 'pressure')
  const direct = route(p, 'pressure', part.amp, 'r', 12)
  const s = new Session(p)
  s.select(part.pad, 'B')
  const heard = listenRoute(s, scaled, 'pressure', 'base')
  const stroke = (link, key, suffix) => read(heard.patch, link, key, part.pad + suffix)
  assert.equal(stroke(scaled, 'on', 'B'), 1)
  assert.equal(stroke(scaled, 'viaAmount', 'B'), 0)
  assert.equal(stroke(scaled, 'viaAmount', 'A'), scaled.viaAmount)
  assert.equal(stroke(direct, 'on', 'B'), 0)
  assert.equal(stroke(direct, 'on', 'A'), 1)
  assert.equal(heard.pad.id, part.pad)
})

test('new depth follows a short stroke and accepts pitch movement in cents', () => {
  const s = new Session(library.get('emptyKit').open().patch)
  s.select(s.pad, 'B')
  const amp = s.group[0].amp
  s.update(amp, 'd', 0.42)
  const timing = s.addModulation('macro', amp.id, 'd')
  const amount = s.param(timing, 'amount')
  assert.equal(amount.value, 0.21)
  assert.equal(amount.format(), '0.21 ms')
  amount.nudge(1, true)
  assert.ok(amount.value > 0.21 && amount.value < 0.23)
  s.select(s.pad, 'A')
  assert.notEqual(s.val(amp, 'd'), 0.42)

  const v = new Session(library.get('bronze').open().patch)
  const ring = v.group[0].fx[0]
  const { link } = v.connect('pressure', ring.id, 'tune')
  const pitch = v.param(link, 'amount')
  assert.equal(pitch.parse('10.5 ct'), 0.105)
  assert.equal(pitch.parse('-1 st'), -1)
  assert.equal(pitch.secondary(0.105), '10.5 ct')
  assert.equal(pitch.format(0.105), '0.105 st')
})

test('new connections start in the target units with room to move', () => {
  const p = build('Motion')
  const b = addPart(p, 'osc', 'Tone', '', { ratio: 5, level: 100 })
  const osc = b.sources[0]
  const filter = insert(p, b, 'filter')
  const s = new Session(p)
  const depth = (m, key) => s.connect('pressure', m.id, key).link.amount
  assert.equal(depth(osc, 'pitch'), 0.2)
  assert.equal(depth(osc, 'ratio'), 0.05)
  assert.equal(depth(osc, 'level'), -10)
  assert.equal(depth(b.amp, 'level'), 3)
  assert.equal(depth(filter, 'cut'), 12)
  assert.equal(route(p, 'velocity', osc, 'pitch', -7).amount, -7)
})

test('trying existing movements uses the same target depth and stroke as connecting', () => {
  const s = new Session(library.get('emptyKit').open().patch)
  s.select(s.pad, 'B')
  const amp = s.group[0].amp
  const before = copy(s.p)
  const trial = (source) => connectionChoice(s, source, amp.id, 'level')
  trial('key').hear()
  const choice = trial('velocity')
  const heard = choice.hear()
  assert.equal(heard.scope, 'B')
  assert.equal(heard.parts[0].id, s.group[0].id)
  assert.equal(choice.current, false)
  assert.deepEqual(s.p, before)
  assert.equal(s.hasHistory, false)
  const { link } = choice.commit()
  assert.deepEqual(s.p, heard.patch)
  assert.equal(s.val(link, 'on'), 1)
  assert.equal(read(s.p, link, 'on', s.pad + 'A'), 0)
  const active = trial('velocity')
  assert.equal(active.current, true)
  assert.deepEqual(active.hear().patch, s.p)
  assert.equal(active.commit().state, 'existing')
  s.undo()
  assert.deepEqual(s.p, before)
})

test('connecting the other stroke enables its own power and keeps the first response', () => {
  const s = new Session(library.get('emptyKit').open().patch)
  const connect = () => s.connect('velocity', s.group[0].amp.id, 'level')
  s.select(s.pad, 'A')
  const { link, state } = connect()
  assert.equal(state, 'added')
  assert.equal(link.on, 0)
  s.update(link, 'amount', -5)
  const first = copy(s.p)

  s.select(s.pad, 'B')
  assert.equal(s.val(link, 'on'), 0)
  assert.deepEqual(connect(), { link, state: 'enabled' })
  assert.equal(s.val(link, 'on'), 1)
  assert.equal(link.on, 0)
  assert.equal(s.p.links.length, 1)
  assert.equal(read(s.p, link, 'on', s.pad + 'A'), 1)
  assert.equal(read(s.p, link, 'amount', s.pad + 'A'), -5)
  assert.equal(s.val(link, 'amount'), link.amount)

  const both = media.open(media.pack(s.p)).patch
  const reopened = new Session(both)
  reopened.select(s.pad, 'B')
  assert.equal(reopened.connect(link.from, link.to, link.key).state, 'existing')
  assert.equal(reopened.state.past.length, 0)

  s.undo()
  assert.deepEqual(s.p, first)
  s.undo(true)
  assert.deepEqual(s.p, both)
})

test('reconnecting a muted local route rejoins shared power without resetting its response', () => {
  const s = new Session(library.get('kit').open().patch)
  const link = s.p.links.find((l) => l.via === 'velocity')
  s.select(s.owners.get(link.to).pad, 'B')
  s.update(link, 'curve', -36)
  s.update(link, 'on', 0)
  const muted = copy(s.p)
  const connect = () => s.connect(link.from, link.to, link.key)

  const choice = connectionChoice(s, link.from, link.to, link.key)
  const heard = choice.hear()
  assert.equal(choice.current, false)
  assert.deepEqual(s.p, muted)
  assert.equal(choice.commit().state, 'enabled')
  assert.deepEqual(s.p, heard.patch)
  assert.equal(s.has(link, 'on'), false)
  assert.equal(s.val(link, 'curve'), -36)
  assert.deepEqual(s.p.links, muted.links)
  assert.equal(connect().state, 'existing')
  s.undo()
  assert.deepEqual(s.p, muted)
})

test('a shared return stays shared and reconnecting only sends the power change', () => {
  const p = library.get('emptyKit').open().patch
  const delay = insert(p, null, 'echo')
  const link = route(p, 'velocity', delay, 'level', -6, '', { on: 0, follow: 2 })
  const messages = []
  const s = new Session(p, (type, change) => {
    if (type === 'structure') messages.push(change.edits)
    if (type === 'value') messages.push([change.node.id, change.key, change.value])
  })
  s.select(s.pad, 'B')

  const { state, link: enabled } = s.connect(link.from, link.to, link.key)
  assert.equal(state, 'enabled')
  assert.deepEqual(enabled, { ...link, on: 1 })
  assert.deepEqual(s.p.local, p.local)
  assert.deepEqual(messages, [[link.id, 'on', 1]])
})

test('an active parallel response wins over a muted one with the same endpoints', () => {
  const p = library.get('init').open().patch
  const level = route(p, 'velocity', p.parts[0].amp, 'level', 6)
  level.on = 0
  const active = { ...level, id: uid(p), on: 1, via: 'pressure' }
  p.links.push(active)
  const s = new Session(p)

  const result = s.connect(level.from, level.to, level.key)
  assert.equal(result.state, 'existing')
  assert.equal(result.link.id, active.id)
  assert.equal(s.state.past.length, 0)
  assert.deepEqual(s.p, p)
})

test('pasting onto a fixed input edits just the selected stroke in one step', () => {
  const p = library.get('emptyKit').open().patch
  const amp = p.parts[0].amp
  const source = route(p, 'velocity', amp, 'level', -9, 'pressure', {
    curve: 42,
    scale: 2,
    viaAmount: 63
  })
  const target = route(p, 'velocity', amp, 'pan', 8, 'pressure', { on: 0 })
  const s = new Session(p)
  s.select(s.pad, 'B')

  const data = copyResponse(p, source)
  const pasted = s.pasteResponse(data, amp.id, 'pan')
  assert.equal(pasted.id, target.id)
  assert.equal(s.val(pasted, 'on'), 1)
  assert.equal(s.val(pasted, 'amount'), -25)
  assert.deepEqual(copyResponse(s.p, pasted, s.local), data)
  assert.deepEqual(s.p.links, p.links)
  assert.deepEqual(Object.keys(s.p.local), [s.local])
  const saved = media.open(media.pack(s.p)).patch
  s.undo()
  assert.deepEqual(s.p, p)
  s.undo(true)
  assert.deepEqual(s.p, saved)
})

test('changing Via on an existing connection needs Shared and creates no stray sources', () => {
  const p = library.get('emptyKit').open().patch
  const amp = p.parts[0].amp
  const via = addMod(p, 'env')
  const source = route(p, 'velocity', amp, 'level', 9, via)
  const target = route(p, 'velocity', amp, 'pan', 8)
  const data = copyResponse(p, source)
  const s = new Session(p)
  s.select(s.pad, 'B')

  assert.throws(() => s.pasteResponse(data, amp.id, 'pan'), /Shared.*Via/)
  assert.equal(s.state.past.length, 0)
  assert.deepEqual(s.p, p)

  s.select(s.pad)
  const pasted = s.pasteResponse(data, amp.id, 'pan')
  assert.equal(pasted.id, target.id)
  assert.equal(pasted.amount, 25)
  assert.equal(s.p.mods.length, p.mods.length + 1)
  assert.notEqual(pasted.via, via.id)
  assert.equal(s.byId.get(pasted.via).kind, 'env')
})

test('a pasted envelope is independent and starts enabled only on the chosen stroke', () => {
  const s = new Session(library.get('kit').open().patch)
  const link = s.p.links.find((l) => l.via === 'velocity')
  const data = copyResponse(s.p, link)
  s.select(s.owners.get(link.to).pad, 'A')

  const pasted = s.pasteResponse(data, link.to, link.key)
  assert.notEqual(pasted.from, link.from)
  assert.equal(pasted.via, link.via)
  assert.equal(s.val(pasted, 'on'), 1)
  assert.equal(read(s.p, pasted, 'on', s.pad + 'B'), 0)
  assert.equal(s.val(link, 'on'), 1)
})

test('the same oscillator depth accepts a percentage or the active input units', () => {
  const s = new Session(library.get('knuckle').open().patch)
  const op = s.group[0].wires[0]
  const link = s.p.links.find((l) => l.to === op.id && l.key === 'depth')
  const depth = s.param(op, 'depth')
  const amount = s.param(link, 'amount')

  assert.equal(depth.parse('20%'), 20)
  assert.equal(depth.parse('330 hz'), 20)
  assert.equal(depth.secondary(20), '330 Hz')
  assert.equal(amount.parse('−165 Hz'), -10)
  assert.equal(amount.secondary(-10), '-165 Hz')
  assert.ok(Number.isNaN(depth.parse('Hz')))

  s.update(op, 'link', 0)
  assert.equal(depth.parse('0,445 cycles'), 50)
  assert.equal(amount.secondary(20), '0.178 cycles')
  assert.ok(Number.isNaN(depth.parse('330 Hz')))

  s.update(op, 'link', 4)
  assert.equal(depth.parse('1.5x'), 18.75)
  assert.equal(depth.secondary(12.5), '1 ×')
  assert.equal(amount.parse('−2 ×'), -25)

  s.update(op, 'link', 2)
  assert.equal(depth.parse('40'), 40)
  assert.equal(depth.secondary(40), '')
  assert.equal(amount.secondary(20), '')
  assert.equal(op.depth, 0)
  assert.equal(s.byId.get(op.from).level, 0)
})

test('auditioning and reconnecting an oscillator preserves direct level, depth and motion', () => {
  const s = new Session(library.get('knuckle').open().patch)
  const part = s.group[0]
  const op = part.wires[0]
  const driver = s.byId.get(op.from)
  const carrier = s.byId.get(op.to)
  const before = copy(s.p)
  assert.equal(op.depth, 0)
  assert.equal(s.byId.get(op.from).level, 0)

  feedChoice(s, driver, carrier, { mode: 2 }).commit()
  feedChoice(s, driver, carrier, { mode: 1 }).commit()
  assert.deepEqual(s.p, before)

  s.update(driver, 'level', 13)
  s.update(op, 'depth', 42)
  const edited = copy(s.p)
  feedChoice(s, driver, null).commit()
  assert.equal(s.byId.get(op.from).level, 13)
  assert.equal(op.depth, 42)
  const mixed = copy(s.p)
  feedChoice(s, driver, carrier, { mode: 1 }).commit()
  assert.deepEqual(s.p, edited)
  assert.throws(() => feedChoice(s, carrier, driver, { mode: 1 }).commit())
  assert.deepEqual(s.p, edited)
  s.undo()
  assert.deepEqual(s.p, mixed)
  s.undo(true)
  assert.deepEqual(s.p, edited)
})

test('the two sticks can use distinct oscillator modes on one connection', () => {
  const s = new Session(library.get('kit').open().patch)
  const b = s.p.parts.find((b) => b.wires?.some((w) => w.to))
  const op = b.wires.find((w) => w.to)
  const driver = s.byId.get(op.from)
  const carrier = s.byId.get(op.to)
  s.select(b.pad, 'B')
  const original = copy(s.p)
  const depth = s.param(op, 'depth')
  assert.equal(depth.parse('0.445 cycles'), 50)
  const mode = feedChoice(s, driver, carrier, { mode: 1 })
  const candidate = mode.hear()
  assert.deepEqual(s.p, original)
  mode.commit()
  assert.deepEqual(s.p, candidate.patch)
  assert.equal(depth.parse('330 Hz'), 20)
  assert.equal(s.val(op, 'link'), 1)
  assert.equal(op.link, 0)
  const after = media.open(media.pack(s.p)).patch
  assert.equal(read(after, op, 'link', b.pad + 'B'), 1)
  assert.equal(read(after, op, 'link', b.pad + 'A'), 0)

  s.undo()
  assert.deepEqual(s.p, original)
})

test('repatching previews one legal wire and leaves the other inputs and direct signal intact', () => {
  const s = new Session(library.get('lilt').open().patch)
  const part = s.group[0]
  const wire = part.sources[0]
  const table = sourceChoice(s, part, 'table', { target: wire, mode: 1 }).commit()
  const pulse = sourceChoice(s, part, 'pulse', { target: wire, mode: 0 }).commit()
  const other = sourceChoice(s, part, 'wave').commit()
  const bank = sourceChoice(s, part, 'bank').commit()
  s.update(table, 'level', 9)
  const original = copy(s.p)
  const steps = s.state.past.length
  const move = wireBetween(part, table, wire)
  const route = feedChoice(s, table, other, { mode: 2, move })
  const preview = route.hear().patch
  assert.deepEqual(s.p, original)
  assert.equal(s.state.past.length, steps)
  route.commit()
  assert.deepEqual(s.p, preview)
  assert.equal(move.to, other.id)
  assert.equal(wireBetween(part, table, wire), undefined)
  assert.equal(table.level, 9)
  assert.equal(move.link, 2)
  assert.equal(wireBetween(part, pulse, wire).to, wire.id)
  assert.throws(() => feedChoice(s, other, table, { mode: 1 }))
  assert.throws(() => feedChoice(s, other, bank, { mode: 2 }))
  assert.deepEqual(s.p, preview)
  s.undo()
  assert.deepEqual(s.p, original)
})
