'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, renderNote } = require('./setup.cjs')
const { insert, replace, remove } = require('../../src/editor/model/compose.js')
const { validate } = require('../../src/editor/model/material.js')
const { copy: clone, paths, lookup, address } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { strip } = require('../../src/editor/model/strip.js')
const S = strip

test('a saved strip reopens numbered EQ controls without accepting malformed names', () => {
  const p = library.get('init').open().patch
  const fx = insert(p, null, 'eq')
  const s = new Session(p)
  const fields = ['gain1', 'freq2', 'width3'].map((key) => address(fx, key))
  S.store(s, 'Tone', fields)
  const restored = new Session(clone(s.p))
  const view = restored.p.views.at(-1)
  assert.deepEqual(S.collect(restored, view.fields).map((c) => c.path), fields)
  for (const key of ['', '1', 'gain.1', 'gain/1']) {
    view.fields[0] = address(fx, key)
    assert.throws(() => validate(restored.p), /Invalid saved control/)
  }
})

const busy = () => {
  const p = library.get('crowded').open().patch
  const filters = p.parts.flatMap((b) => b.fx.filter((m) => m.kind === 'filter'))
  p.views = [
    {
      name: 'Distance',
      pad: '',
      fields: [
        address(p.parts[0].sources[0], 'morph'),
        address(p.parts[9].fx[0], 'cut'),
        address(p.parts[11].fx[0], 'decay')
      ]
    },
    { name: 'Cutoffs', pad: '', fields: filters.map((m) => address(m, 'cut')) }
  ]
  return new Session(p)
}
const from = (s, i = 0) => S.collect(s, s.p.views[i].fields)
const render = (p, keys = [48]) => renderNote(p, { keys, velocity: 97, frames: 33600 })
const error = (a, b) => Math.sqrt(a.reduce((v, x, i) => v + (x - b[i]) ** 2, 0) / a.length)

test('strip captions follow the parameters a macro moves, including indirect paths', () => {
  const s = new Session(library.get('loom').open().patch)
  const target = (name) => S.macroTargets(s, s.p.mods.find((m) => m.name === name))
  assert.equal(target('Spread').caption, 'Detune · Stereo')
  assert.equal(target('Bite').caption, 'Cutoff · Warp')
  assert.match(target('Bite').hint, /Strike → Tines · Hood · Cutoff/)

  const strings = new Session(library.get('ridgeline').open().patch)
  const caption = (name) =>
    S.macroTargets(strings, strings.p.mods.find((m) => m.name === name)).caption
  assert.equal(caption('Auto'), 'Stroke depth')
  assert.equal(caption('Hand'), 'Position')

  const drum = new Session(library.get('rebound').open().patch)
  const felt = drum.p.mods.find((m) => m.name === 'Felt')
  assert.deepEqual(S.macroTargets(drum, felt), { caption: 'Damper', hint: 'Damper · A' })

  const source = s.p.parts[0].sources[0]
  assert.equal(s.param(source, 'shape').compact(1.7), 'Saw 70%')
  assert.equal(s.param(source, 'shape').format(1.7), 'Triangle → Saw 70%')
})

test('A named strip stores addresses. All editors still operate on the same parameter', () => {
  const s = busy(),
    set = from(s)
  assert.deepEqual(
    set.map((c) => c.owner.name),
    ['Glass · Core', 'Glass · Right', 'Air · Right']
  )
  const { m, key } = set[1]
  assert.equal(s.param(m, key), s.param(s.p.parts[9].fx[0], 'cut'))
  assert.equal(s.state.past.length, 0)
  const out = render(s.p)
  const w = S.store(
    s,
    'Glint',
    set.map((c) => c.path)
  )
  assert.deepEqual(render(s.p), out)
  assert.equal(s.state.past.length, 1)
  const copy = new Session(validate(clone(s.p)))
  const label = copy.p.views.find((v) => v.name === w.name)
  assert.deepEqual(
    S.collect(copy, label.fields).map((c) => c.owner.name),
    ['Glass · Core', 'Glass · Right', 'Air · Right']
  )
  s.edit('Exchange', (p) => replace(p, m, 'drive'))
  assert.equal(from(s).length, 2)
  s.edit('Return', (p) => replace(p, m, 'filter'))
  assert.equal(from(s).length, 3)
  s.edit('Remove', (p) => remove(p, m))
  assert.equal(s.p.views[0].fields.length, 2)
  s.undo()
  assert.equal(s.p.views[0].fields.length, 3)
})

test('A relative trim uses the same interval, recovers after a clamp and takes one undo', () => {
  const s = busy(),
    set = from(s, 1),
    values = () => from(s, 1).map((c) => s.val(c.m, c.key))
  assert.equal(set.length, 8)
  assert.equal(S.matching(s, set[0]).length, 8)
  const start = values()
  const ctl = S.trim(s, set)
  ctl.begin()
  ctl.value = 6
  ctl.value = -3
  ctl.value = 12
  ctl.end()
  assert.equal(ctl.value, 0)
  assert.deepEqual(
    values(),
    start.map((v) => 2 * v)
  )
  assert.equal(s.state.past.length, 1)
  s.undo()
  assert.deepEqual(values(), start)
  const c = from(s, 1)[0]
  s.update(c.m, c.key, 14000)
  const trimmed = S.trim(s, from(s, 1))
  trimmed.begin()
  trimmed.value = 12
  assert.equal(values()[0], 20000)
  trimmed.value = 1
  assert.ok(Math.abs(values()[0] - 14000 * 2 ** (1 / 12)) < 1e-6)
  trimmed.end(true)
  assert.equal(values()[0], 14000)
  assert.equal(s.state.past.length, 1)
  assert.throws(() => S.trim(s, from(s)))
})

test('a strip trim walks intervals relative to each oscillator', () => {
  const s = new Session(library.get('luma').open().patch)
  const sources = s.p.parts[0].sources
  const items = S.collect(s, sources.map((m) => address(m, 'ratio')))
  const before = items.map((c) => c.m.ratio)
  const ctl = S.trim(s, items)
  ctl.begin()
  ctl.nudge(1)
  assert.equal(ctl.format(), '× 1.25')
  assert.deepEqual(items.map((c) => c.m.ratio), before.map((value) => value * 1.25))
  ctl.end(true)
  assert.deepEqual(items.map((c) => c.m.ratio), before)
})

test('Turning three edits into a macro preserves both sounds, the existing motion and the base controls', () => {
  const s = busy(),
    base = clone(s.p),
    fields = from(s)
  const gesture = S.capture(s, fields)
  const end = [89, 7900, 2730]
  fields.forEach((c, i) => s.update(c.m, c.key, end[i]))
  const altered = clone(s.p)
  assert.equal(S.changes(s, gesture).length, 3)
  const m = S.makeMacro(s, gesture, 'Light')
  assert.equal(s.p.links.length, base.links.length + 3)
  assert.equal(m.value, 100)
  assert.deepEqual(s.p.links.slice(0, base.links.length), base.links)
  assert.deepEqual(
    from(s).map((c) => c.m[c.key]),
    from(busy()).map((c) => c.m[c.key])
  )
  const links = paths(s.p, m.id)
  assert.ok(Math.abs(links[1].amount - 12 * Math.log2(end[1] / 2030)) < 1e-6)
  validate(s.p)
  for (const keys of [[39], [49, 55]]) {
    m.value = 0
    assert.deepEqual(render(s.p, keys), render(base, keys))
    m.value = 100
    assert.deepEqual(render(s.p, keys), render(altered, keys))
  }
  m.value = 50
  const mid = clone(base)
  from(new Session(mid)).forEach((c, i) => {
    const target = lookup(mid, c.m.id)
    target[c.key] = i === 1 ? Math.sqrt(end[i] * c.m[c.key]) : (end[i] + c.m[c.key]) / 2
  })
  assert.ok(error(render(s.p), render(mid)) < 1e-6)
  s.undo()
  assert.deepEqual(s.p, altered)
})

test('A fit that needs a bipolar route keeps endpoints. A wider change is rejected intact', () => {
  const s = busy(),
    c = from(s)[2]
  const first = S.capture(s, [c])
  s.update(c.m, c.key, 4200)
  const plan = S.changes(s, first)[0]
  assert.equal(plan.scale, 1)
  assert.equal(plan.base - plan.amount, 790)
  assert.equal(plan.base + plan.amount, 4200)
  s.update(c.m, c.key, 6000)
  const before = clone(s.p)
  assert.throws(() => S.makeMacro(s, first, 'Impossible'), /exceeds/)
  assert.deepEqual(s.p, before)
})

test('Learn a graph drag from an empty strip, keep its first start and exclude one axis', () => {
  const p = library.get('turn').open().patch
  const { id } = insert(p, null, 'eq', { freq2: 840, gain2: 3 })
  const s = new Session(p, (type, edit) => {
    if (type === 'history') S.learn(s, take, edit.before)
  })
  const take = S.capture(s)
  const plot = (hz, db, cancel) => {
    const eq = s.byId.get(id)
    s.begin('Band 2')
    s.update(eq, 'freq2', hz)
    s.update(eq, 'gain2', db)
    s.finish(cancel)
  }
  plot(560, 0, true)
  assert.equal(take.points.length, 0)
  plot(510, 7)
  assert.deepEqual(
    take.points.map((p) => p.start),
    [840, 3]
  )
  plot(420, 9)
  const gain = S.control(s, id + '.gain2')
  S.toggle(s, take, gain)
  plot(320, 11)
  assert.equal(take.points.length, 1)
  S.toggle(s, take, gain)
  assert.equal(S.changes(s, take).length, 1)
  plot(210, 6)
  const end = render(s.p)
  const macro = S.makeMacro(s, take, 'Speak')
  assert.deepEqual(
    paths(s.p, macro.id).map((l) => l.amount),
    [-24, -5]
  )
  assert.ok(error(render(s.p), end) < 1e-7)
  macro.value = 0
  lookup(p, id).gain2 = 11
  assert.ok(error(render(s.p), render(p)) < 1e-7)
})

test('A Ghost gesture keeps its inherited base and leaves Centre unmodified', () => {
  const s = new Session(library.get('kit').open().patch)
  const snare = s.p.pads.find((p) => p.name === 'Snare')
  s.select(snare.id, 'B')
  const {
    amp: m,
    sends: [send]
  } = s.group[1]
  const gesture = S.capture(s)
  const before = clone(s.p)
  s.update(m, 'wait', 1)
  s.update(send, 'level', 73)
  assert.ok(S.learn(s, gesture, before))
  const macro = S.makeMacro(s, gesture, 'Skim')
  const links = paths(s.p, macro.id)
  assert.equal(s.has(send, 'level'), false)
  assert.equal(s.val(m, 'wait'), 23)
  assert.equal(links.length, 2)
  assert.ok(links.every((l) => s.val(l, 'on') && !l.on))
  s.select(snare.id, 'A')
  assert.ok(links.every((l) => !s.val(l, 'on')))
  assert.deepEqual(s.group[1].amp, before.parts.find((b) => b.id === m.id || b.amp.id === m.id).amp)
  validate(s.p)
})

test('a balance gesture keeps every path editable and respects local drum levels', () => {
  const s = new Session(library.get('latch').open().patch)
  const group = s.group[0].fx[0]
  const [skin, wires] = group.lanes
  const levels = group.lanes.map((m) => address(m, 'level'))
  s.select(s.pad, 'B')
  s.update(wires, 'level', 34)
  s.select(s.pad)
  const start = clone(s.p)
  const take = S.capture(s, S.collect(s, [...levels, address(group, 'mix')]))
  s.update(skin, 'level', 22)
  s.update(wires, 'level', 65)
  s.update(group.lanes[2], 'level', 12)
  const edited = clone(s.p)
  const knob = S.makeMacro(s, take, 'Colour')
  const links = paths(s.p, knob.id)
  assert.deepEqual(
    links.map((l) => l.to),
    group.lanes.map((m) => m.id)
  )
  assert.deepEqual(s.p.links.slice(0, start.links.length), start.links)
  assert.deepEqual(group, start.parts[0].fx[0])

  const strike = (p, alt) =>
    renderNote(validate(p), { pad: s.pad, keys: [s.padData.key], alt, velocity: 91, frames: 15600 })
  for (const [value, p] of [
    [0, start],
    [100, edited]
  ]) {
    knob.value = value
    for (const alt of [false, true]) assert.ok(error(strike(s.p, alt), strike(p, alt)) < 1e-7)
  }
  s.select(s.pad, 'B')
  assert.deepEqual(
    links.map((l) => s.val(l, 'on')),
    [1, 0, 1]
  )
  s.select(s.pad, 'A')
  assert.deepEqual(
    links.map((l) => s.val(l, 'on')),
    [1, 1, 1]
  )
  s.undo()
  assert.deepEqual(s.p, edited)
})

test('a missing processor cannot redirect an unfinished gesture to another control', () => {
  const s = new Session(library.get('kiln').open().patch)
  const stage = s.p.parts[0].fx[0]
  const base = stage.lanes[0],
    click = stage.lanes[2]
  const edge = click.fx[0]
  const fields = S.collect(s, [
    address(base, 'level'),
    address(click, 'level'),
    address(edge, 'cut')
  ])
  const gesture = S.capture(s, fields)
  s.update(base, 'level', 32)
  s.update(edge, 'cut', 6900)
  s.edit('Remove click', (p) => remove(p, edge))
  const saved = clone(s.p)
  assert.throws(() => S.makeMacro(s, gesture, 'Open'), /Edge is no longer available/)
  assert.deepEqual(saved, s.p)
  assert.equal(S.captured(s, gesture.points[2]), undefined)
  s.undo()
  assert.deepEqual(
    S.changes(s, gesture).map((c) => c.m.name),
    ['Base', 'Edge']
  )
  s.undo(true)
  gesture.points = gesture.points.filter((point) => S.captured(s, point))
  const macro = S.makeMacro(s, gesture, 'Open')
  assert.deepEqual(
    paths(s.p, macro.id).map((l) => l.amount),
    [-55]
  )
  validate(s.p)
})

test('One macro follows five hand-set vowels, including the turns between its two ends', () => {
  const { vowelAt } = require('../../src/editor/model/vowels.js')
  const { media } = require('../../src/editor/model/material.js')
  const s = new Session(library.get('flume').open().patch)
  const target = [...s.byId.values()].find((m) => m.name === 'Throat' && m.kind === 'filter')
  Object.assign(target, vowelAt(0))
  const gesture = S.capture(s)
  const set = (i) => {
    const before = clone(s.p)
    Object.assign(target, vowelAt(i))
    S.learn(s, gesture, before)
  }
  for (let i = 1; i <= 4; i++) {
    set(i)
    S.mark(s, gesture)
    S.mark(s, gesture)
    assert.equal(gesture.stops.length, i)
  }
  const last = clone(s.p)
  const macro = S.makeMacro(s, gesture, 'Speak')
  const pose = S.macroTargets(s, macro)
  assert.equal(pose.caption, 'Cutoff · F2:F1')
  assert.match(pose.hint, /Pipe · Throat · F2:F1/)
  const live = media.open(media.pack(s.p)).patch
  const curves = paths(live, macro.id).map((l) => lookup(live, l.to))
  assert.equal(curves.length, 2)
  assert.ok(curves.every((m) => m.kind === 'contour' && m.line.held.length === 5))
  const sound = (p) => renderNote(p, { keys: [48], velocity: 97, frames: 4096 })
  const manual = clone(last)
  for (const step of [0, 1, 1.5, 2, 3, 3.75, 4]) {
    lookup(live, macro.id).value = step * 25
    Object.assign(lookup(manual, target.id), vowelAt(step))
    assert.ok(error(sound(live), sound(manual)) < 1e-6)
  }
  s.undo()
  assert.deepEqual(s.p, last)
})

test('A marked change can return home or begin late without bending the straight controls', () => {
  const s = new Session(library.get('init').open().patch)
  const source = s.group[0].sources[0]
  const take = S.capture(s)
  const edit = (values) => {
    const before = clone(s.p)
    Object.assign(source, values)
    S.learn(s, take, before)
  }
  const pan = source.pan
  edit({ pan: pan + 54, pitch: 7 })
  S.mark(s, take)
  edit({ pan, pitch: 14, cents: 21 })
  const plans = S.changes(s, take)
  assert.deepEqual(
    plans.find((x) => x.key === 'pan').line.map((x) => x.level),
    [0, 1, 0]
  )
  assert.deepEqual(
    plans.find((x) => x.key === 'cents').line.map((x) => x.level),
    [0, 0, 1]
  )
  assert.equal(plans.find((x) => x.key === 'pitch').line, undefined)
  const c = S.control(s, address(source, 'cents'))
  S.toggle(s, take, c)
  const macro = S.makeMacro(s, take, 'Rise')
  const routes = paths(s.p, macro.id)
  assert.equal(routes.length, 2)
  assert.ok(routes.some((l) => l.key === 'pitch' && l.to === source.id))
  assert.equal(source.cents, 21)
})

test('A bent macro on the alternate stroke leaves the main hit untouched', () => {
  const s = new Session(library.get('kit').open().patch)
  const pad = s.p.pads.find((d) => d.name === 'Snare')
  s.select(pad.id, 'B')
  const m = s.group[1].amp
  const take = S.capture(s, S.collect(s, [address(m, 'wait')]))
  const start = s.val(m, 'wait')
  s.update(m, 'wait', 1)
  S.mark(s, take)
  s.update(m, 'wait', start)
  const macro = S.makeMacro(s, take, 'Knock')
  const shape = lookup(s.p, paths(s.p, macro.id)[0].to)
  const [link] = paths(s.p, shape.id)
  assert.equal(link.to, m.id)
  assert.equal(s.val(link, 'on'), 1)
  assert.equal(s.val(m, 'wait'), start)
  s.select(pad.id, 'A')
  assert.equal(s.val(link, 'on'), 0)
  validate(s.p)
})
