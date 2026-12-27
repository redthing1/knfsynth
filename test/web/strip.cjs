'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const M = require('./setup.cjs')
const S = M.strip
const busy = () => new M.Session(M.library.get('crowded').open().patch)
const from = (s, i = 0) => S.collect(s, s.p.views[i].fields)
const render = (p, keys = [48]) => M.renderNote(p, { keys, velocity: 97, frames: 33600 })
const error = (a, b) => Math.sqrt(a.reduce((v, x, i) => v + (x - b[i]) ** 2, 0) / a.length)

test('A named strip stores addresses. All editors still operate on the same parameter', () => {
  const s = busy(),
    set = from(s)
  assert.deepEqual(
    set.map((c) => c.owner.name),
    ['Glass', 'Haze', 'Ash']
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
  const copy = new M.Session(M.validate(M.copy(s.p)))
  const label = copy.p.views.find((v) => v.name === w.name)
  assert.deepEqual(
    S.collect(copy, label.fields).map((c) => c.owner.name),
    ['Glass', 'Haze', 'Ash']
  )
  s.edit('Exchange', (p) => M.replace(p, m, 'drive'))
  assert.equal(from(s).length, 2)
  s.edit('Return', (p) => M.replace(p, m, 'filter'))
  assert.equal(from(s).length, 3)
  s.edit('Remove', (p) => M.remove(p, m))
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

test('Turning three edits into a macro preserves both sounds, the existing motion and the base controls', () => {
  const s = busy(),
    base = M.copy(s.p),
    fields = from(s)
  const gesture = S.capture(s, fields)
  const end = [89, 7900, 2730]
  fields.forEach((c, i) => s.update(c.m, c.key, end[i]))
  const altered = M.copy(s.p)
  assert.equal(S.changes(s, gesture).length, 3)
  const m = S.makeMacro(s, gesture, 'Light')
  assert.equal(s.p.links.length, 48)
  assert.equal(m.value, 100)
  assert.deepEqual(s.p.links.slice(0, 45), base.links)
  assert.deepEqual(
    from(s).map((c) => c.m[c.key]),
    from(busy()).map((c) => c.m[c.key])
  )
  const links = M.paths(s.p, m.id)
  assert.ok(Math.abs(links[1].amount - 12 * Math.log2(end[1] / 2030)) < 1e-6)
  M.validate(s.p)
  for (const keys of [[39], [49, 55]]) {
    m.value = 0
    assert.deepEqual(render(s.p, keys), render(base, keys))
    m.value = 100
    assert.deepEqual(render(s.p, keys), render(altered, keys))
  }
  m.value = 50
  const mid = M.copy(base)
  from(new M.Session(mid)).forEach((c, i) => {
    const target = M.lookup(mid, c.m.id)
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
  const before = M.copy(s.p)
  assert.throws(() => S.makeMacro(s, first, 'Impossible'), /exceeds/)
  assert.deepEqual(s.p, before)
})

test('A Ghost gesture keeps its inherited base and leaves Centre unmodified', () => {
  const s = new M.Session(M.library.get('kit').open().patch)
  const snare = s.p.pads.find((p) => p.name === 'Snare')
  s.select(snare.id, 'B')
  const m = s.group[1].amp,
    fields = S.collect(s, [M.address(m, 'wait'), M.address(m, 'send')])
  const gesture = S.capture(s, fields)
  const before = M.copy(s.p)
  s.update(m, 'wait', 1)
  s.update(m, 'send', 73)
  const macro = S.makeMacro(s, gesture, 'Skim')
  const links = M.paths(s.p, macro.id)
  assert.equal(s.has(m, 'send'), false)
  assert.equal(s.val(m, 'wait'), 23)
  assert.equal(links.length, 2)
  assert.ok(links.every((l) => s.val(l, 'on') && !l.on))
  s.select(snare.id, 'A')
  assert.ok(links.every((l) => !s.val(l, 'on')))
  assert.deepEqual(s.group[1].amp, before.parts.find((b) => b.id === m.id || b.amp.id === m.id).amp)
  M.validate(s.p)
})
