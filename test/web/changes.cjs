'use strict'

const test = require('node:test')
const { partialKit } = require('./support/partials.cjs')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { samePhrase } = require('../../src/editor/model/changes.js')
const { addPart, publish, remove, addEvent } = require('../../src/editor/model/compose.js')
const { create } = require('../../src/editor/model/create.js')
const { media } = require('../../src/editor/model/material.js')
const { copy, lookup, uid } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { colors, limits } = require('../../src/knf/patch/catalog.js')

function editing(key) {
  const messages = []
  const { patch, other } = library.get(key).open()
  const session = new Session(
    patch,
    (type, m) => {
      if (type === 'structure') messages.push(m.edits)
    },
    other
  )
  return { session, messages }
}

test('rename, pin and history changes do not disturb the player', () => {
  const { session: s, messages } = editing('crowded')
  s.edit('Rename', (p) => (p.parts[0].name = 'New name'))
  s.edit('View', (p) => (p.views = [{ name: 'Tone', pad: '', fields: [p.parts[0].amp.id + '.a'] }]))
  s.undo()
  s.undo()
  s.undo(true)
  assert.deepEqual(messages, [[], [], [], [], []])
})

test('undo and redo send just the parameter or drawing that moved', () => {
  const { session: s, messages } = editing('crowded')
  const { amp, sources } = s.group[0]
  const original = amp.a
  const control = s.param(amp, 'a')
  control.begin()
  control.set(271)
  control.end()
  s.undo()
  s.undo(true)
  const change = { id: amp.id, key: 'a', scope: '', value: original }
  assert.deepEqual(messages, [[change], [{ ...change, value: 271 }]])

  const m = s.byId.get(sources[0].id)
  const frames = copy(m.frames)
  s.reshape(m, (v) => (v[0][0] = 0.22))
  s.undo()
  assert.deepEqual(messages.at(-1), [{ id: m.id, key: 'frames', scope: '', value: frames }])
})

test('undo and A/B restore noise color while a modulator tint stays local to the editor', () => {
  const { session: s, messages } = editing('crowded')
  const noise = s.p.parts.flatMap((part) => part.sources).find((m) => m.kind === 'noise')
  const before = noise.color
  const after = (before + 1) % 4
  const color = s.param(noise, 'color')
  color.begin()
  color.set(after)
  color.end()
  s.undo()
  s.undo(true)
  s.compare(1)
  s.compare(0)
  const expected = (value) => [{ id: noise.id, key: 'color', value, scope: '' }]
  assert.deepEqual(messages, [before, after, before, after].map(expected))

  s.edit('Tint', (p) => {
    const mod = p.mods[0]
    mod.color = colors.find((tint) => tint !== mod.color)
  })
  assert.deepEqual(messages.at(-1), [])
})

test('a local parameter can rejoin the shared sound, including through undo', () => {
  const { session: s, messages } = editing('emptyKit')
  const pad = s.pad,
    amp = s.group[0].amp
  s.select(pad, 'B')
  const scope = s.local
  s.edit('Shorter', (p) => {
    p.local[scope] = { [amp.id + '.d']: 20 }
  })
  s.clearLocal(amp, 'd')
  s.undo()
  assert.deepEqual(
    messages,
    [20, null, 20].map((value) => [{ id: amp.id, key: 'd', scope, value }])
  )
})

test('routing, ordering, stroke keys and new modules require a fresh graph', () => {
  const { session: s, messages } = editing('crowded')
  s.edit('Move', (p) => p.parts.reverse())
  s.undo()
  s.edit('Wire', (p) => {
    p.links[0].from = 'random'
  })
  s.edit('Add', (p) => addPart(p, 'osc'))
  assert.deepEqual(messages, [null, null, null, null])
  const kit = editing('emptyKit')
  kit.session.edit('Move pad', (p) => p.pads[0].key++)
  assert.deepEqual(kit.messages, [null])
})

test('a rejected structural edit leaves both the document and history intact', () => {
  const { session: s, messages } = editing('init')
  const before = copy(s.p)
  assert.throws(
    () =>
      s.edit('Bad cable', (p) => {
        const part = p.parts[0]
        const { id } = part.sources[0]
        part.wires = [create('wire', uid(p), '', { from: id, to: id })]
      }),
    /routing/
  )
  assert.deepEqual(s.p, before)
  assert.equal(s.state.past.length, 0)
  assert.deepEqual(messages, [[]])
})

test('opening a patch finds unlisted macros and respects an explicit opt-out', () => {
  const { session: s } = editing('init')
  const { id } = s.edit('Macro', () => s.newMovement('macro'))
  delete s.p.automation
  const saved = media.open(media.pack(s.p)).patch
  assert.deepEqual(saved.automation, [id])
  publish(saved, lookup(saved, id), 0)
  assert.equal(media.open(media.pack(saved)).patch.automation, undefined)
})

test('new macros fill gaps without displacing controls or reassigning saved macros', () => {
  const { session: s } = editing('init')
  const amp = s.p.parts[0].amp
  s.edit('Reserve attack', (p) => publish(p, amp, 2, 'a'))
  const add = () => s.edit('Macro', () => s.newMovement('macro'))
  const first = add()
  assert.deepEqual(s.p.automation, [first.id, amp.id + '.a'])
  s.undo()
  assert.deepEqual(s.p.automation, ['', amp.id + '.a'])
  s.undo(true)
  assert.equal(s.p.automation[0], first.id)
  s.edit('Local', (p) => publish(p, lookup(p, first.id), 0))
  const link = s.addModulation('macro', amp.id, 'd')
  assert.deepEqual(s.p.automation, [link.from, amp.id + '.a'])
  for (let i = 2; i < limits.macroSlots; i++) add()
  const full = [...s.p.automation]
  const extra = add()
  const saved = media.open(media.pack(s.p)).patch
  assert.deepEqual(saved.automation, full)
  assert.equal(full.length, limits.macroSlots)
  assert.ok(lookup(saved, extra.id) && !full.includes(extra.id) && !full.includes(first.id))
})

test('Host lanes follow identity, survive recall and never shift to a new occupant', () => {
  const { session: s, messages } = editing('bass')
  const [first, second] = s.p.automation
  s.edit('Move lane', (p) => publish(p, s.byId.get(first), limits.macroSlots))
  assert.equal(s.p.automation[0], '')
  assert.equal(s.p.automation.at(-1), first)
  assert.deepEqual(messages, [[]])

  assert.throws(() => publish(s.p, s.byId.get(second), limits.macroSlots), /in use/)
  s.edit('Rename and move', (p) => {
    s.byId.get(first).name = 'Bend'
    p.mods.reverse()
  })
  const reopened = media.open(media.pack(s.p)).patch
  assert.equal(lookup(reopened, reopened.automation.at(-1)).name, 'Bend')

  s.edit('Remove', (p) => remove(p, s.byId.get(first)))
  assert.equal(s.p.automation[1], second)
  assert.equal(s.p.automation[0], '')
  assert.ok(!s.p.automation.includes(first))
  s.undo()
  assert.equal(s.p.automation.at(-1), first)
  s.undo()
  s.undo()
  assert.equal(s.p.automation[0], first)
})

test('Host automation rejects missing and duplicate targets before importing either side', () => {
  const p = library.get('undertow').open().patch
  const id = p.automation[0]
  const lfo = p.mods.find((m) => m.kind === 'lfo').id
  for (const list of [
    [id, id],
    [id + '.value'],
    [lfo + '.rate', lfo + '.rate'],
    ['n9999'],
    [lfo],
    [p.parts[0].id],
    [null],
    Array(limits.macroSlots + 1).fill('')
  ]) {
    assert.throws(() => media.open({ ...p, automation: list }), /Invalid/)
  }
})

test('an engine exchange keeps shared ports and releases parked controls and routes', () => {
  const { session: s } = editing('slalom')
  const filter = s.group[0].fx[0]
  const route = s.p.links.find((l) => l.to === filter.id && l.key === 'cut')
  const cut = filter.id + '.cut'
  const on = route.id + '.on'
  s.edit('Assign', (p) => {
    publish(p, filter, 5, 'cut')
    publish(p, filter, 6, 'type')
    publish(p, route, 7, 'on')
  })
  assert.throws(() => publish(s.p, filter, 5, 'type'), /in use/)

  // both engines have a type selector but the choices differ.
  s.swapModule(filter, 'edge')
  assert.deepEqual(s.p.automation.slice(4), [cut, '', on])
  assert.equal(s.reflect(filter.id, 'type', 1), false)
  s.swapModule(filter, 'drive')
  assert.equal(s.p.automation.length, 4)
  assert.throws(() => publish(s.p, route, 7, 'on'), /shared control/)
  s.undo()
  assert.deepEqual(s.p.automation.slice(4), [cut, '', on])
  s.undo()
  assert.deepEqual(s.p.automation.slice(4), [cut, filter.id + '.type', on])
})

test('shared automation follows history without changing a local stroke', () => {
  const { session: s } = editing('kit')
  const { amp } = s.group[0]
  s.edit('Assign', (p) => publish(p, amp, 5, 'd'))
  s.select(s.pad, 'A')
  const decay = s.param(amp, 'd')
  decay.set(410)
  assert.ok(s.reflect(amp.id, 'd', 93))
  assert.equal(amp.d, 93)
  assert.equal(decay.value, 410)
  s.undo()
  assert.equal(s.val(s.byId.get(amp.id), 'd'), 93)
  s.reflect(amp.id, 'd', 125)
  s.undo(true)
  assert.equal(s.byId.get(amp.id).d, 125)
  assert.equal(s.val(s.byId.get(amp.id), 'd'), 410)
})

test('host playback updates every view without a gesture or history entry', () => {
  const events = []
  const s = new Session(library.get('undertow').open().patch, (type) => events.push(type))
  const id = s.p.automation[0]
  const macro = s.byId.get(id)
  const dial = s.param(macro, 'value')
  const strip = s.param(macro, 'value')
  const shown = []
  for (const view of [dial, strip]) view.watch((p) => shown.push(p.value))
  s.reflect(id, 'value', 78.75)
  assert.deepEqual(shown, [100, 100, 78.75, 78.75])
  assert.equal(macro.value, 78.75)
  assert.equal(s.state.past.length, 0)
  assert.deepEqual(events, [])

  dial.begin()
  dial.set(24)
  assert.equal(s.reflect(id, 'value', 95), false)
  assert.equal(strip.value, 24)
  dial.end()
  assert.deepEqual(events, ['value', 'history'])
  s.undo()
  assert.equal(s.byId.get(id).value, 78.75)
})

test('undo and redo leave unrelated automation alone even during a drag', () => {
  const { session: s } = editing('undertow')
  const id = s.p.automation[0]
  const amp = s.group[0].amp
  const decay = s.param(amp, 'd')
  const start = decay.value
  decay.begin()
  decay.set(350)
  s.reflect(id, 'value', 35)
  decay.end()
  s.reflect(id, 'value', 48)
  s.undo()
  assert.equal(s.byId.get(amp.id).d, start)
  assert.equal(s.byId.get(id).value, 48)
  s.reflect(id, 'value', 67)
  s.reflect('main', 'level', -11)
  s.undo(true)
  assert.equal(s.byId.get(amp.id).d, 350)
  assert.equal(s.byId.get(id).value, 67)
  assert.equal(s.p.main.level, -11)
})

test('pattern history keeps the synth, live clock and automation in place', () => {
  const { session: s } = editing('crowded')
  const { seq, serial, main } = s.p
  const initial = copy(seq)
  const amp = s.group[0].amp
  const control = s.param(amp, 'a')
  const tempo = s.param(seq, 'bpm')
  const strike = s.param(seq.events[0], 'v')
  const old = seq.events[0].v
  let added

  s.arrange('Add note', (draft) => {
    added = addEvent(draft, 1, { key: 82, v: 83 })
  })
  assert.ok(s.reflect(main.id, 'level', -17))
  assert.equal(s.byId.get(added.id), added)
  assert.equal(s.param(amp, 'a'), control)
  assert.equal(s.param(seq, 'bpm'), tempo)
  assert.notEqual(s.param(s.p.seq.events[0], 'v'), strike)
  strike.value = 49
  assert.equal(s.p.seq.events[0].v, old)
  assert.equal(s.state.past.length, 1)
  s.undo()
  assert.equal(s.p.seq, seq)
  assert.deepEqual(s.p.seq, initial)
  assert.equal(s.p.serial, serial)
  assert.equal(s.byId.has(added.id), false)
  s.undo(true)
  assert.equal(s.byId.get(added.id), added)
  assert.equal(s.group[0].amp, amp)
  assert.equal(s.p.main, main)
  assert.equal(s.p.main.level, -17)
  assert.equal(s.param(seq, 'bpm'), tempo)
  control.value = 174
  assert.equal(amp.a, 174)
  s.undo()
  s.undo()
  assert.deepEqual(s.p.seq, initial)
  s.undo(true)
  s.undo(true)
  assert.equal(s.group[0].amp.a, 174)
  assert.equal(s.byId.get(added.id).key, 82)
})

test('invalid and empty pattern drafts leave the original, selection and history alone', () => {
  const { session: s, messages } = editing('kit')
  const before = copy(s.p)
  s.arrange('Nothing', () => {})
  assert.throws(() => s.arrange('Bad length', ({ seq }) => (seq.steps = 0)))
  assert.throws(() => s.arrange('Unknown pad', ({ seq }) => (seq.events[0].pad = 'n88888')))
  assert.deepEqual(s.p, before)
  assert.equal(s.state.past.length, 0)
  assert.deepEqual(messages, [])
})

test('a strike drag keeps the synth and any concurrently automated controls through undo or cancel', () => {
  const { session: s, messages } = editing('undertow')
  const graph = s.p.parts
  const amp = graph[0].amp
  const ctl = s.param(amp, 'a')
  const e = s.p.seq.events[0]
  const initial = copy(e)
  const pitch = s.param(e, 'key')
  pitch.begin()
  pitch.set(67)
  s.reflect('main', 'level', -18)
  pitch.end()
  assert.equal(s.state.past[0].p, undefined)
  assert.deepEqual(s.state.past[0].pattern.events[0], initial)
  s.undo()
  assert.deepEqual(s.p.seq.events[0], initial)
  assert.equal(s.param(amp, 'a'), ctl)
  assert.equal(s.p.main.level, -18)
  s.undo(true)
  assert.equal(s.p.seq.events[0].key, 67)
  assert.equal(messages.at(-1)[0].key, 'key')

  const hit = s.p.seq.events[0]
  s.begin('Change velocity', hit)
  s.update(hit, 'v', 33)
  assert.ok(s.reflect('main', 'level', -20))
  s.finish(true)
  assert.equal(s.p.seq.events[0].v, initial.v)
  assert.equal(s.p.main.level, -20)
  assert.equal(s.p.parts, graph)
  assert.equal(ctl, s.param(amp, 'a'))
  assert.equal(s.state.past.length, 1)
})

test('A/B rewinds only for a different preview performance', () => {
  const { patch, other } = library.get('ripple').open()
  const changes = []
  const s = new Session(
    patch,
    (type, x) => {
      if (type === 'structure') changes.push(x)
    },
    other
  )
  s.compare(1)
  assert.equal(changes.at(-1).rewind, true)
  s.duplicate()
  assert.equal(changes.at(-1).rewind, false)

  const p = copy(patch)
  p.seq.events.reverse()
  const n = p.seq.events[0]
  n.id = 'n' + ++p.serial
  n.v = 63
  assert.ok(samePhrase(patch, p))
  n.key++
  assert.equal(samePhrase(patch, p), false)

  const kit = library.get('kit').open().patch
  const b = copy(kit)
  const pad = b.pads.find((x) => x.id === b.seq.events[0].pad)
  pad.key++
  assert.equal(samePhrase(kit, b), false)
})

test('an engine swap retires its controls and depths but preserves other live bindings', () => {
  const { session: s, messages } = editing('crowded')
  const part = s.group[0]
  const source = part.sources[0]
  const filter = part.fx[0]
  const linked = s.p.links.find((r) => r.to === source.id)
  const amount = s.param(linked, 'amount')
  const morph = s.param(source, 'morph')
  const cutoff = s.param(filter, 'cut')
  const original = source.morph

  s.swapModule(source, 'noise')
  assert.equal(messages.at(-1), null)
  assert.ok(!s.byId.has(linked.id))
  assert.equal(s.param(filter, 'cut'), cutoff)
  cutoff.set(3400)
  assert.equal(filter.cut, 3400)
  s.finish()

  s.swapModule(source, 'wave')
  assert.notEqual(s.param(source, 'morph'), morph)
  const restored = s.byId.get(linked.id)
  assert.notEqual(s.param(restored, 'amount'), amount)
  const depth = restored.amount
  amount.set(0)
  morph.set(100)
  assert.equal(restored.amount, depth)
  assert.equal(source.morph, original)
  assert.equal(s.param(filter, 'cut'), cutoff)
  s.undo()
  assert.equal(s.group[0].sources[0].kind, 'noise')
  s.undo()
  assert.notEqual(s.group[0].fx[0].cut, 3400)
})

test('a late partial edit can be cancelled, undone and redone without touching the other side', () => {
  const s = new Session(partialKit(), () => {}, partialKit())
  const source = () => s.p.parts.at(-1).sources[0]
  const row = (bank) => bank.points.at(-1).levels
  const level = () => row(source().partials).at(-1)
  const initial = level()
  const second = JSON.stringify(s.other)
  const set = (n) =>
    s.reshape(source(), (bank) => {
      const values = row(bank)
      values[values.length - 1] = n
    })

  s.begin('Last partial')
  set(0.37)
  s.finish(true)
  assert.equal(level(), initial)
  set(initial)
  assert.equal(s.state.past.length, 0)

  const changed = initial === 1 ? 0 : 1
  set(changed)
  assert.equal(level(), changed)
  s.undo()
  assert.equal(level(), initial)
  s.undo(true)
  assert.equal(level(), changed)
  assert.equal(JSON.stringify(s.other), second)
})
