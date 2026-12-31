'use strict'
const test = require('node:test')
const a = require('node:assert/strict')
const { hasLevel, controlUse } = require('../../src/editor/model/assignment.js')
const {
  canFeed,
  audioGraph,
  inputTargets,
  oscillatorPath,
  oscillatorLines
} = require('../../src/editor/model/oscillators.js')
const { library } = require('./setup.cjs')
const {
  addSource,
  route: addRoute,
  replace,
  remove,
  addMod,
  addEvent,
  removePad,
  copyResponse,
  pasteResponse,
  insert,
  addPart
} = require('../../src/editor/model/compose.js')
const { validate, media } = require('../../src/editor/model/material.js')
const {
  copy: clone,
  lookup,
  spec,
  incoming,
  read,
  partTypes,
  constituents
} = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { copyParts, paste, pastePad, copyPad } = require('../../src/editor/model/transfer.js')
const { shapes } = require('../../src/knf/patch/catalog.js')
const roundtrip = (p) => validate(clone(p))
const shell = (p) => p.parts.find((b) => b.name === 'Shell')
const wires = (p) => p.parts.find((b) => b.name === 'Wires')

test('All factory states are ordinary JSON and all their addresses resolve', () => {
  for (const entry of library.values()) {
    const { patch, other } = entry.open()
    for (const p of [patch, other]) {
      if (!p) continue
      a.deepEqual(roundtrip(p), p)
      for (const part of p.parts)
        for (const wire of part.wires || []) a.ok(wire.to, p.name + ' · ' + part.name)
      for (const l of p.links) {
        a.ok(lookup(p, l.from))
        a.ok(spec(p, lookup(p, l.to), l.key).span)
        a.ok(spec(p, l, 'amount'))
      }
    }
  }
})

test('One drawing is one undo, Escape discards the entire gesture', () => {
  const s = new Session(library.get('relay').open().patch)
  const p0 = JSON.stringify(s.p)
  const m = s.group[0].fx[0]
  s.begin('Filter plot')
  for (let i = 1; i <= 65; i++) {
    s.update(m, 'cut', 100 + 30 * i)
    s.update(m, 'q', i)
  }
  s.finish()
  a.equal(s.state.past.length, 1)
  const p1 = JSON.stringify(s.p)
  s.undo()
  a.equal(JSON.stringify(s.p), p0)
  s.undo(true)
  a.equal(JSON.stringify(s.p), p1)
  s.begin('Filter plot')
  s.update(s.group[0].fx[0], 'cut', 9999)
  s.finish(true)
  a.equal(JSON.stringify(s.p), p1)
})

test('Revisit editors by identity across parts, shared output, removals and undo', () => {
  const s = new Session(library.get('crowded').open().patch)
  const [a1, a2] = s.group,
    filter = a1.fx[0].id
  s.rememberEditor(filter)
  s.rememberEditor(s.p.main.id)
  a.equal(s.editorFor(), filter)
  s.rememberEditor(a2.amp.id)
  a.equal(s.editorFor(null), s.p.main.id)
  a.equal(s.editorFor(), a2.amp.id)
  a.equal(s.editorFor(a1), filter)
  s.compare(1)
  a.equal(s.editorFor(), s.group[0].sources[0].id)
  s.compare(0)
  a.equal(s.editorFor(a1), filter)
  a.equal(s.state.past.length, 0)
  s.edit('Move filter', () => a2.fx.push(a1.fx.pop()))
  a.equal(s.editorFor(a1), a1.sources[0].id)
  s.undo()
  a.equal(s.editorFor(s.group[0]), filter)
  a.equal(s.editorFor(), a2.amp.id)
})

test('Reopening a pad restores its last part and editor, even after a change of stroke', () => {
  const s = new Session(library.get('kit').open().patch),
    b = wires(s.p)
  s.select(b.pad)
  s.solo = b.id
  s.rememberEditor(b.amp.id)
  s.select(s.p.pads.find((p) => p.id !== b.pad).id)
  a.equal(s.solo, b.id)
  s.rememberEditor(s.group[0].sources[0].id)
  s.select(b.pad, 'B')
  a.equal(s.editorFor(), b.amp.id)
  a.equal(s.state.past.length, 0)
})

test('Desk choices, solo, scope and A/B edits do not leak between patch histories', () => {
  const s = new Session(library.get('kit').open().patch)
  const b = wires(s.p)
  s.select(b.pad, 'B')
  s.solo = b.id
  a.equal(s.state.past.length, 0)
  const p = s.param(b.amp, 'wait')
  a.equal(p.value, 23)
  p.value = 10
  s.duplicate()
  s.param(wires(s.p).amp, 'wait').value = 42
  s.compare(0)
  a.equal(s.val(b.amp, 'wait'), 10)
  s.undo()
  a.equal(s.val(wires(s.p).amp, 'wait'), 23)
  s.compare(1)
  a.equal(s.val(wires(s.p).amp, 'wait'), 42)
  s.undo()
  a.equal(s.val(wires(s.p).amp, 'wait'), 10)
  s.undo()
  a.equal(s.val(wires(s.p).amp, 'wait'), 23)
})

test('A ghost can rejoin an evolving common value, including the depth of a route', () => {
  const s = new Session(library.get('kit').open().patch)
  const b = wires(s.p),
    m = b.amp,
    l = s.p.links.find((r) => r.to === m.id && r.key === 'wait')
  const change = (scope, n, k, value) => {
    s.select(b.pad, scope)
    s.update(n, k, value)
  }
  change('B', l, 'amount', -6)
  change('B', m, 'wait', 9)
  change('', m, 'wait', 32)
  change('', l, 'amount', 4)
  s.select(b.pad, 'A')
  a.equal(s.val(m, 'wait'), 32)
  a.equal(s.val(l, 'amount'), 4)
  s.select(b.pad, 'B')
  a.equal(s.val(m, 'wait'), 9)
  a.equal(s.val(l, 'amount'), -6)
  s.clearLocal(m, 'wait')
  a.equal(s.val(m, 'wait'), 32)
  a.equal(s.val(l, 'amount'), -6)
  change('', m, 'wait', 34)
  s.select(b.pad, 'B')
  a.equal(s.val(m, 'wait'), 34)
  roundtrip(s.p)
})

test('Unchanged and cancelled gestures never create a local override', () => {
  const s = new Session(library.get('kit').open().patch)
  const b = wires(s.p)
  s.select(b.pad, 'A')
  const p = s.param(b.amp, 'wait'),
    initial = p.value
  p.begin()
  p.set(90)
  p.end(true)
  a.equal(p.value, initial)
  a.equal(s.has(b.amp, 'wait'), false)
  p.begin()
  p.set(68)
  p.set(initial)
  p.end()
  a.equal(s.has(b.amp, 'wait'), false)
  a.equal(s.state.past.length, 0)
})

test('Operator order is independent of signal order and cannot create cycles', () => {
  const p = library.get('init').open().patch,
    b = p.parts[0],
    x = b.sources[0]
  const y = addSource(p, b, 'osc', {}, x)
  const z = addSource(p, b, 'wave', {}, y)
  a.equal(canFeed(b, x, z), false)
  a.equal(canFeed(b, x, y), false)
  a.equal(canFeed(b, z, x), true)
  b.sources.reverse()
  roundtrip(p)
  b.wires[0].to = z.id
  a.throws(() => roundtrip(p), /routing/)
})

test('Trace any oscillator to its mix point and stop at an ambiguous input', () => {
  const p = library.get('init').open().patch,
    b = p.parts[0],
    carrier = b.sources[0]
  const middle = addSource(p, b, 'pulse', {}, carrier)
  const source = addSource(p, b, 'wave', {}, middle)
  const tail = addSource(p, b, 'osc', {}, source)
  const order = (focus) => oscillatorPath(b, focus).map((x) => x.node)
  for (const m of b.sources) a.deepEqual(order(m), [tail, source, middle, carrier])
  const rail = oscillatorLines(b)
  a.deepEqual(
    rail.byOutput.get(carrier).map((x) => x.node),
    order(middle)
  )
  a.deepEqual(rail.branches, [])

  const extra = addSource(p, b, 'osc', {}, middle)
  a.deepEqual(order(carrier), [middle, carrier])
  a.deepEqual(order(source), [tail, source, middle, carrier])
  a.deepEqual(order(extra), [extra, middle, carrier])
  a.deepEqual(oscillatorPath(b, carrier)[0].inputs, [source, extra])
  a.deepEqual(order(b.amp), [])
  a.equal(inputTargets(b, b.amp.id).chosen, carrier)
  a.equal(inputTargets(b, middle.id).chosen, middle)
  a.deepEqual(
    oscillatorLines(b, tail).branches.map((e) => e.from),
    [extra]
  )
  a.deepEqual(
    oscillatorLines(b, extra).branches.map((e) => e.from),
    [source, tail]
  )
  a.deepEqual(
    oscillatorLines(b, b.amp)
      .byOutput.get(carrier)
      .map((x) => x.node),
    order(carrier)
  )
})

test('Duty and pulse phase respond to either polarity and negative modulation', () => {
  const p = library.get('init').open().patch
  const osc = p.parts[0].sources[0]
  const link = addRoute(p, 'wheel', osc, 'pulseMix', -50)
  const s = new Session(p)
  const node = s.byId.get(osc.id)
  const check = (idle) => {
    for (const key of ['duty', 'pulsePhase']) a.equal(!!controlUse(s, node, key)?.idle, idle)
  }
  check(false)
  s.update(s.byId.get(link.id), 'on', 0)
  check(true)
  s.setMonitor(node.id, 'pulse')
  check(false)
  a.equal(controlUse(s, node, 'charge')?.idle, undefined)
  s.setMonitor()
  check(true)
  for (const level of [-10, 10]) {
    s.update(node, 'pulseMix', level)
    check(false)
  }
})

test('Edge bias can act through resonance, clipping or a gesture on either', () => {
  const p = library.get('init').open().patch
  const edge = insert(p, p.parts[0], 'edge', { clip: 0, q: 0 })
  delete edge.bias
  const s = new Session(media.open(p).patch)
  const m = s.byId.get(edge.id)
  a.equal(m.bias, 0)
  const idle = () => controlUse(s, m, 'bias')?.label
  a.equal(idle(), 'Raise Reso or Clip')
  s.update(m, 'clip', 40)
  a.equal(idle(), undefined)
  s.update(m, 'clip', 0)
  s.edit('Resonance', (patch) => addRoute(patch, 'pressure', m, 'q', 40))
  a.equal(idle(), undefined)
})

test('an earlier Comb has a clean loop until Drive is raised', () => {
  const p = library.get('init').open().patch
  const comb = insert(p, p.parts[0], 'comb', { feedback: 0 })
  delete comb.loopDrive
  const s = new Session(media.open(p).patch)
  const m = s.byId.get(comb.id)
  const drive = s.param(m, 'loopDrive')
  a.equal(drive.value, 0)
  a.ok(drive.at(0.5) > 1 && drive.at(0.5) < 3)
  for (const key of ['loopDrive', 'damp', 'stretch']) {
    a.equal(controlUse(s, m, key)?.idle, true)
  }
  a.equal(controlUse(s, m, 'tap'), undefined)
  s.edit('Return', (patch) => addRoute(patch, 'pressure', m, 'feedback', -45))
  a.equal(controlUse(s, m, 'loopDrive'), undefined)
})

test('a feedback harmonic becomes audible when a controller opens the loop', () => {
  const p = library.get('init').open().patch
  const source = addSource(p, p.parts[0], 'fmo', { feedback: 0 })
  const link = addRoute(p, 'pressure', source, 'feedback', 80)
  const s = new Session(p)
  const m = s.byId.get(source.id)
  const idle = () => controlUse(s, m, 'harmonic')?.label
  a.equal(idle(), undefined)
  s.update(s.byId.get(link.id), 'on', 0)
  a.equal(idle(), 'Raise Feedback')
  s.update(m, 'feedback', 10)
  a.equal(idle(), undefined)
})

test('a moving Wrap edge can open from a plain triangle', () => {
  const p = library.get('init').open().patch
  const source = addSource(p, p.parts[0], 'wrap', { turns: 1, unison: 2 })
  const link = addRoute(p, 'pressure', source, 'turns', 2)
  const s = new Session(p)
  const m = s.byId.get(source.id)
  const idle = (key) => controlUse(s, m, key)?.label
  a.equal(idle('fold'), undefined)
  s.update(s.byId.get(link.id), 'on', 0)
  a.equal(idle('fold'), 'Raise Drive')
  a.equal(idle('core'), 'Raise Drive')
  s.update(m, 'turns', 3)
  s.update(m, 'core', 100)
  a.equal(idle('turns'), 'Lower Core')
  a.equal(idle('fold'), 'Lower Core')
  a.equal(idle('detune'), undefined)
  a.equal(idle('symmetry'), undefined)
})

test('Charge follows both the moving waveform and an added pulse', () => {
  const p = library.get('init').open().patch
  const osc = p.parts[0].sources[0]
  osc.shape = 0
  const link = addRoute(p, 'wheel', osc, 'shape', 2)
  const s = new Session(p)
  const node = s.byId.get(osc.id)
  const idle = () => !!controlUse(s, node, 'charge')?.idle
  a.equal(idle(), false)
  s.update(s.byId.get(link.id), 'on', 0)
  for (const shape of [0, 1, 1.3, 2, 3, 3.75, 4]) {
    s.update(node, 'shape', shape)
    a.equal(idle(), shape <= 1 || shape === 4)
  }
  s.update(node, 'unison', 2)
  s.update(node, 'waveSpan', 2)
  a.equal(idle(), false)
  s.update(node, 'shape', 2)
  a.equal(idle(), true)
  s.update(node, 'unison', 3)
  a.equal(idle(), false)
  s.update(node, 'unison', 2)
  s.update(node, 'pulseMix', -20)
  a.equal(idle(), false)
})

test('The direct contribution follows the range of a modulation', () => {
  const p = library.get('init').open().patch,
    b = p.parts[0]
  const m = addSource(p, b, 'osc', { unison: 3 }, b.sources[0])
  const link = addRoute(p, 'velocity', m, 'level', -47)
  const s = new Session(p)
  const op = s.byId.get(m.id)
  const gain = s.byId.get(link.id)
  a.equal(hasLevel(s, op), false)
  a.equal(controlUse(s, op, 'stereo').idle, true)
  a.equal(controlUse(s, op, 'detune'), undefined)
  s.update(gain, 'scale', 1)
  a.equal(hasLevel(s, op), true)
  a.equal(controlUse(s, op, 'stereo').idle, false)
  s.update(gain, 'on', 0)
  s.update(s.byId.get(b.wires[0].id), 'link', 2)
  a.equal(controlUse(s, op, 'detune').idle, true)
  s.update(op, 'level', 47)
  a.equal(controlUse(s, op, 'detune').idle, false)
})

test('A Drum stroke can take the operator into the mix on its own', () => {
  const s = new Session(library.get('kit').open().patch)
  const b = shell(s.p)
  const op = s.byId.get(b.wires[0].from)
  s.select(b.pad, 'A')
  s.update(op, 'level', 0)
  a.equal(hasLevel(s, op), false)
  s.select(b.pad, 'B')
  s.update(op, 'level', 18)
  a.equal(hasLevel(s, op), true)
  s.select(b.pad, 'A')
  a.equal(hasLevel(s, op), false)
})

test('Changing and saving an engine parks its modulation, audio input and local values', () => {
  let p = library.get('kit').open().patch
  const b = shell(p),
    m = b.sources[0],
    id = m.id
  const from = p.mods.find((t) => t.kind === 'env')
  const l = addRoute(p, from, m, 'skew', 30)
  p.local[b.pad + 'B'][l.id + '.amount'] = -50
  p.local[b.pad + 'B'][id + '.skew'] = 81
  replace(p, m, 'noise')
  a.deepEqual(audioGraph(b).edges, [])
  a.equal(b.wires[0].to, id)
  a.ok(!lookup(p, l.id))
  p = roundtrip(p)
  replace(p, lookup(p, id), 'osc')
  a.equal(audioGraph(shell(p)).edges[0].to.id, id)
  a.equal(p.local[b.pad + 'B'][id + '.skew'], 81)
  a.equal(p.local[b.pad + 'B'][l.id + '.amount'], -50)
  a.equal(lookup(p, l.id).from, from.id)
  roundtrip(p)
})

test('A parked engine uses the same modulation sources and depth limits as the live path', () => {
  const p = library.get('kit').open().patch
  const part = shell(p)
  const osc = part.sources[0]
  const from = p.mods.find((m) => m.kind === 'env')
  const route = addRoute(p, from, osc, 'skew', 30)
  replace(p, osc, 'noise')
  roundtrip(p)

  for (const change of [
    (v) => (v.parked.find((l) => l.id === route.id).from = part.id),
    (v) => (v.parked.find((l) => l.id === route.id).via = 'loop'),
    (v) => (v.parked.find((l) => l.id === route.id).amount = 10000),
    (v) => (v.follows = part.amp.id),
    (v) => (v.followers = [part.amp.id])
  ]) {
    const file = clone(p)
    change(shell(file).sources[0].variants.osc)
    a.throws(() => media.open(file), /Invalid/)
  }
  for (const target of [wires(p).sources[0].id, part.sources[1].id, part.amp.id]) {
    const file = clone(p)
    shell(file).wires[0].to = target
    a.throws(() => media.open(file), /Invalid/)
  }
  const duplicate = clone(p)
  shell(duplicate).wires.push({ ...part.wires[0], id: 'n999' })
  a.throws(() => media.open(duplicate), /Invalid/)
  remove(p, part.sources[1])
  a.equal(part.wires?.length || 0, 0)
  roundtrip(p)
})

test('An independent part keeps internal wiring. Shared modulation stays shared only when requested', () => {
  const p = library.get('relay').open().patch,
    b = p.parts[0]
  const n = p.mods.length
  const data = copyParts(p, [b], 'shared')
  const q = paste(p, data, '', true)
  a.equal(n, p.mods.length)
  a.equal(q.wires[0].to, q.sources[0].id)
  a.notEqual(q.wires[0].to, b.sources[0].id)
  const independent = paste(p, data)
  a.ok(p.mods.length > n)
  const input = (o) => incoming(p, o.wires[0].id, 'depth')[0].from
  a.equal(input(q), input(b))
  a.notEqual(input(independent), input(b))
  roundtrip(p)
})

test('Copies keep the other engine, its local controls and its operator chain on their own pad', () => {
  const p = library.get('kit').open().patch,
    b = shell(p),
    m = b.sources[0],
    scope = b.pad + 'B'
  const shape = addMod(p, 'env', 'Rising'),
    via = addMod(p, 'macro', 'Edge')
  const r = addRoute(p, shape, m, 'skew', 25, via)
  p.local[scope][m.id + '.skew'] = 71
  p.local[scope][r.id + '.amount'] = -43
  replace(p, m, 'noise')
  const dest = library.get('emptyKit').open().patch
  const d = pastePad(
    dest,
    copyPad(
      p,
      p.pads.find((d) => d.id === b.pad)
    )
  )
  const q = roundtrip(dest),
    copy = q.parts.find((a) => a.pad === d.id && a.name === b.name),
    fresh = copy.sources[0]
  a.equal(fresh.kind, 'noise')
  replace(q, fresh, 'osc')
  const out = incoming(q, fresh.id, 'skew').find((l) => lookup(q, l.from).name === 'Rising')
  a.equal(lookup(q, out.via).name, 'Edge')
  a.equal(read(q, out, 'amount', d.id + 'B'), -43)
  a.equal(read(q, fresh, 'skew', d.id + 'B'), 71)
  a.equal(copy.wires[0].to, fresh.id)
  a.equal(m.kind, 'noise')
  const common = paste(p, copyParts(p, [b]), b.pad, true)
  replace(p, common.sources[0], 'osc')
  const shared = incoming(p, common.sources[0].id, 'skew').find((l) => l.from === shape.id)
  a.equal(shared.via, via.id)
  a.notEqual(shared.id, r.id)
  a.equal(read(p, shared, 'amount', scope), -43)
  a.equal(common.wires[0].to, common.sources[0].id)
  const plain = paste(p, copyParts(p, [b], 'shared'), b.pad)
  replace(p, plain.sources[0], 'osc')
  a.equal(p.local[scope][plain.sources[0].id + '.skew'], undefined)
  roundtrip(p)
  roundtrip(q)
})

test('A temporarily hidden amount can return to a named strip, and retiring its source removes it', () => {
  const p = library.get('kit').open().patch,
    b = shell(p),
    m = b.sources[0],
    scope = b.pad + 'B'
  const shape = addMod(p, 'env', 'Rising'),
    via = addMod(p, 'macro', 'Edge')
  const r = addRoute(p, shape, m, 'skew', 25, via)
  const field = r.id + '.amount'
  p.local[scope][field] = -43
  p.views = [{ name: 'Touch', pad: b.pad, fields: [field] }]
  replace(p, m, 'noise')
  a.equal(p.views[0].fields[0], field)
  remove(p, via)
  replace(p, m, 'osc')
  a.equal(lookup(p, r.id).via, '')
  a.equal(p.local[scope][field], -43)
  replace(p, m, 'noise')
  remove(p, shape)
  a.deepEqual(p.views, [])
  roundtrip(p)
  replace(p, m, 'osc')
  a.equal(lookup(p, r.id), undefined)
  a.equal(p.local[scope]?.[field], undefined)
  roundtrip(p)
})

test('Duplicate Turn with new controllers, then restore the wide drawing independently', () => {
  const p = library.get('turn').open().patch,
    part = p.parts[2],
    m = part.sources[0]
  const q = paste(p, copyParts(p, [part], 'shared')),
    copy = q.sources[0]
  replace(p, copy, 'bank')
  const controls = incoming(p, copy.id, 'seek')
  a.equal(controls.length, 4)
  a.equal(controls.filter((l) => l.from === 'pressure').length, 1)
  const original = incoming(p, m.id)
  for (const l of controls) {
    if (l.from !== 'pressure') a.ok(!original.some((n) => n.from === l.from))
  }
  a.notEqual(copy.partials, m.variants.bank.partials)
  a.deepEqual(copy.partials, m.variants.bank.partials)
  roundtrip(p)
})

test('A pad travels as one playable object. Its performance stays behind', () => {
  const src = library.get('kit').open().patch,
    data = copyPad(src, src.pads[1]),
    p = library.get('emptyKit').open().patch
  const d = pastePad(p, data)
  a.equal(p.pads.length, 2)
  a.equal(p.seq.events.length, 2)
  const b = wires(p)
  a.equal(b.pad, d.id)
  a.equal(read(p, b.amp, 'wait', d.id + 'B'), 23)
  const t = pastePad(p, copyPad(p, d), true)
  a.notEqual(t.key, d.key)
  a.equal(t.note, d.note)
  const w = p.parts.find((q) => q.pad === t.id && q.name === 'Wires')
  a.equal(read(p, w.amp, 'wait', t.id + 'B'), 23)
  const l = (m) => incoming(p, m.amp.id, 'wait')[0].from
  a.equal(l(w), l(b))
  addEvent(p, 4, { pad: t.id })
  roundtrip(p)
  removePad(p, t)
  a.equal(p.seq.events.length, 2)
  a.ok(!p.local[t.id + 'B'])
  roundtrip(p)
})

test('Only the timing, curve and sensitivity can be lifted into a different instrument', () => {
  const p = library.get('relay').open().patch
  const l = incoming(p, p.parts[0].fx[0].id, 'cut')[0]
  const data = copyResponse(p, l),
    q = library.get('kit').open().patch,
    b = wires(q)
  const r = pasteResponse(q, data, b.amp, 'level')
  a.equal(lookup(q, r.from).d, lookup(p, l.from).d)
  a.equal(r.via, 'velocity')
  a.equal(r.amount, (l.amount * 36) / 72)
  lookup(q, r.from).d = 999
  a.notEqual(lookup(p, l.from).d, 999)
  roundtrip(q)
})

test('Bad imports fail before entering the editor or render thread', () => {
  for (const bad of [
    (p) => (p.serial = 1),
    (p) => (p.parts[0].amp.a = -10),
    (p) => p.parts[1].sources[0].frames[0].pop(),
    (p) => (p.mods[0].id = p.parts[1].id),
    (p) => (p.links[0].from = 'nowhere'),
    (p) => (p.links[2].amount = Infinity),
    (p) => (p.seq.events[0].holds = { broken: 1 }),
    (p) => (p.seq.events[0].step = -1),
    (p) => (p.parts[0].wires[0].to = p.parts[0].sources[1].id),
    (p) => (p.local = { noSuchStroke: {} })
  ]) {
    const p = library.get('relay').open().patch
    bad(p)
    a.throws(() => validate(p))
  }
})

test('A stroke owns only the drawing it touches. Drawings can be parked, pasted and rejoined', () => {
  for (const [kind, { key }] of Object.entries(shapes)) {
    if (!partTypes.has(kind)) continue
    const patch = library.get('emptyKit').open().patch,
      b = patch.parts[0]
    const id = (kind === 'body' ? insert(patch, b, kind) : addSource(patch, b, kind)).id
    const s = new Session(patch)
    const m = () => s.byId.get(id)
    const first = clone(m()[key])
    const alter = (points, v) => {
      if (kind === 'wave') points[0][0] = v
      else if (kind === 'table') {
        const frame = points.rows[0].frames[0]
        frame.samples = frame.samples.slice()
        frame.samples[0] = v
      } else if (kind === 'field') points[1].bands[2] = v
      else if (kind === 'contact') points[0].level = 100 * v
      else if (kind === 'bank') points.points[0].levels[2] = v
      else if (kind === 'take')
        points.id = v > 1 ? '' : v < 0.2 ? 'shell' : v < 0.3 ? 'edge' : 'deep'
      else if (kind === 'body') points.levels[0] = v
      else throw Error('No test drawing for ' + kind)
    }
    s.select(s.pad, 'B')
    s.begin('Draw')
    s.reshape(m(), (points) => alter(points, 0.44))
    s.reshape(m(), (points) => alter(points, 0.22))
    s.finish()
    const changed = clone(s.val(m(), key))
    a.notDeepEqual(changed, first)
    a.deepEqual(m()[key], first)
    a.equal(s.state.past.length, 1)
    s.undo()
    a.deepEqual(s.val(m(), key), first)
    s.undo(true)
    a.deepEqual(s.val(m(), key), changed)
    s.edit('Away', (p) => replace(p, m(), kind === 'body' ? 'filter' : 'noise'))
    validate(clone(s.p))
    a.equal(s.has(m(), key), false)
    s.edit('Back', (p) => replace(p, m(), kind))
    a.deepEqual(s.val(m(), key), changed)
    const other = library.get('emptyKit').open().patch
    const second = pastePad(other, copyPad(s.p, s.padData))
    const target = other.parts.find((p) => p.pad === second.id)
    const sound = constituents(target).find((o) => o.kind === kind)
    a.deepEqual(read(other, sound, key, second.id + 'B'), changed)
    a.deepEqual(sound[key], first)
    validate(other)
    s.select(s.pad)
    s.reshape(m(), (points) => alter(points, 0.11))
    const current = clone(m()[key])
    s.select(s.pad, 'B')
    a.deepEqual(s.val(m(), key), changed)
    s.clearLocal(m(), key)
    a.deepEqual(s.val(m(), key), current)
    s.reshape(m(), (points) => {
      if (kind === 'table') {
        const frame = points.rows[0].frames[0]
        frame.samples = frame.samples.map(() => 1.1)
      } else alter(points, 1.1)
    })
    a.throws(() => validate(s.p))
  }
})

test('A new component added to one stroke uses normal power overrides', () => {
  const s = new Session(library.get('emptyKit').open().patch)
  s.select(s.pad, 'B')
  const part = s.edit('Extra part', (p) => s.localize(addPart(p, 'noise', 'Noise', s.pad), s.pad))
  const fx = s.edit('Filter', (p) => s.localize(insert(p, s.group[0], 'filter'), s.pad))
  const link = s.edit('Link', (p) => s.localize(addRoute(p, 'velocity', fx, 'cut', 14), s.pad))
  for (const m of [part, fx, link]) {
    a.equal(m.on, 0)
    a.equal(s.val(m, 'on'), 1)
    a.equal(read(s.p, m, 'on', s.pad + 'A'), 0)
    a.equal(s.has(m, 'on'), true)
  }
  validate(s.p)
})

test('Retuning a chord swaps the final occupied key only and leaves no hidden event', () => {
  const patch = library.get('init').open().patch
  patch.seq.events = []
  for (const key of [48, 52, 55]) addEvent(patch, 2, { key })
  const s = new Session(patch)
  const knob = s.param(s.p.seq.events[0], 'key')
  knob.begin()
  knob.set(52)
  knob.set(54)
  knob.set(55)
  knob.end()
  a.deepEqual(
    s.p.seq.events.map((e) => e.key),
    [55, 52, 48]
  )
  validate(s.p)
  a.equal(s.state.past.length, 1)
  s.undo()
  a.deepEqual(s.p, patch)
  s.update(s.p.seq.events[0], 'key', 52)
  a.deepEqual(
    s.p.seq.events.map((e) => e.key),
    [52, 48, 55]
  )
  s.p.seq.events[2].key = 48
  a.throws(() => validate(s.p), /duplicate/)
})

test('Chord following survives copying between shared targets and remains local to the route', () => {
  const p = library.get('relay').open().patch
  const l = addRoute(p, 'velocity', p.bus.at(-1).lanes[0].fx[0], 'level', -12)
  l.follow = 2
  const copy = copyResponse(p, l)
  const shared = pasteResponse(p, copy, p.main, 'level')
  const part = pasteResponse(p, copy, p.parts[0].amp, 'level')
  a.equal(shared.follow, 2)
  a.equal(part.follow, 0)
  roundtrip(p)
})

test('Older files keep Last when restoring a parked route', () => {
  const p = library.get('kit').open().patch
  const osc = shell(p).sources[0]
  const l = addRoute(p, 'velocity', osc, 'skew', 30)
  replace(p, osc, 'noise')
  delete l.follow
  for (const active of p.links) delete active.follow

  const q = media.open(p).patch
  replace(q, lookup(q, osc.id), 'osc')
  a.equal(lookup(q, l.id).follow, 0)
  a.ok(q.links.every((r) => r.follow === 0))
  roundtrip(q)
})

test('level-only resonators open with their original shared, alternate and parked drawings', () => {
  const p = library.get('emptyKit').open().patch
  const part = p.parts[0]
  const scope = part.pad + 'B'
  const live = insert(p, part, 'body')
  const saved = insert(p, part, 'body')
  for (const node of [live, saved]) {
    node.modes = node.modes.levels
    p.local[scope] ||= {}
    p.local[scope][node.id + '.modes'] = node.modes.toReversed()
  }
  replace(p, saved, 'filter')
  const opened = media.open(media.pack(p)).patch
  const [body, parked] = opened.parts[0].fx
  replace(opened, parked, 'body')
  for (const node of [body, parked]) {
    a.deepEqual(node.modes.levels, live.modes)
    const alt = read(opened, node, 'modes', scope)
    a.deepEqual(alt.levels, live.modes.toReversed())
    a.ok(node.modes.cents.every((n) => n === 0))
    a.ok(alt.lengths.every((n) => n === 1))
  }
  const alt = read(opened, body, 'modes', scope)
  alt.cents[4] = -317
  alt.lengths[4] = 2.5
  a.deepEqual(media.open(media.pack(opened)).patch, opened)
  alt.cents[4] = 1201
  a.throws(() => validate(opened))
  alt.cents[4] = 0
  alt.lengths[4] = 0
  a.throws(() => validate(opened))
})
