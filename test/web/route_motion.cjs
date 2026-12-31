'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { engine, math } = require('./setup.cjs')
const { fields } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const {
  addMod,
  addPart,
  processResponse,
  insert,
  route
} = require('../../src/editor/model/compose.js')
const { contourTarget, idleScan, routeMotion } = require('../../src/editor/model/route_motion.js')
const { Session } = require('../../src/editor/model/session.js')

test('Key starts a frequency assignment at one octave per octave and follows bends', () => {
  const p = build('Breath')
  const b = addPart(p, 'bank', 'Body', '', { air: 67, airWidth: 48 })
  const source = b.sources[0]
  const filter = insert(p, b, 'filter', { cut: 320, key: 0 })
  const s = new Session(p)
  const { link } = s.connect('key', source.id, 'airWidth')
  s.connect('key', filter.id, 'cut')
  const amount = s.param(link, 'amount')
  assert.equal(amount.secondary(), '100 %')
  assert.equal(amount.parse('50%'), 18)
  assert.equal(amount.parse('50 ct'), 0.5)

  for (const key of [36, 48, 60, 72, 84]) {
    const player = engine(48000)
    player.message({ type: 'program', patch: s.p, restart: true })
    player.message({ type: 'on', key, v: 100, id: 'test' })
    const left = new Float32Array(128),
      right = new Float32Array(128)
    for (const bend of [0, 7]) {
      player.message({ type: 'bend', value: bend })
      for (let i = 0; i < 24; ++i) player.render(left, right)
      const controls = player.info().controls
      const ratio = 2 ** ((key + bend - 60) / 12)
      const width = controls[source.id][fields.bank.indexOf('airWidth')]
      const cutoff = controls[filter.id][fields.filter.indexOf('cut')]
      assert.ok(Math.abs(width / 48 - ratio) < 1e-6)
      assert.ok(Math.abs(cutoff / 320 - ratio) < 1e-6)
    }
  }
})

test('a shared gesture can land at a new pitch without retuning the filter', () => {
  const p = build('Slide')
  const part = addPart(p)
  const filter = insert(p, part, 'filter', { cut: 340 })
  const bend = addMod(p, 'contour', 'Bend', { mode: 0, lift: 1 })
  bend.line.held = [
    { at: 0, level: 0 },
    { at: 0.31, level: 0.68, bend: 21 },
    { at: 1, level: 1, bend: -19 }
  ]
  bend.line.loop = 0
  const pitch = route(p, bend, part.amp, 'pitch', -12)
  const cut = route(p, bend, filter, 'cut', 24)
  const s = new Session(p)
  const move = routeMotion(s, pitch, bend)
  assert.equal(move.gate, 1)
  assert.equal(move.samples[0].main, 0)
  assert.equal(move.samples.at(-1).main, -12)
  assert.equal(move.peak.x, 1)
  assert.equal(move.samples.find((point) => point.x === 0.31).main, -12 * 0.68)
  s.update(pitch, 'amount', move.depth(-7))
  assert.equal(routeMotion(s, pitch, bend).low, -7)
  const sweep = routeMotion(s, cut, bend)
  assert.equal(sweep.edge(sweep.amount), 1360)
  assert.equal(sweep.depth(680), 12)
  s.undo()
  assert.equal(s.p.links[0].amount, -12)
})

test('the motion plot resolves a shallow vibrato and still has a scale at zero', () => {
  const p = build('Vibrato')
  const part = addPart(p)
  const source = addMod(p, 'lfo')
  const link = route(p, source, part.amp, 'pitch')
  const s = new Session(p)
  const motion = () => routeMotion(s, link, source)
  const { low, high, span } = motion()
  assert.ok(high - low > span / 2)
  s.update(link, 'amount', 0)
  assert.ok(motion().span > 0)
})

test('a pressure drawing reads its own cutoff through wheel depth before any key is down', () => {
  const p = build('Touch')
  const part = addPart(p)
  const filter = insert(p, part, 'filter', { cut: 800 })
  const link = route(p, 'pressure', filter, 'cut', 72, 'wheel')
  const shape = processResponse(p, link)
  route(p, 'velocity', filter, 'cut', -12)
  const s = new Session(p)
  const assignment = s.byId.get(link.id)
  const move = routeMotion(s, assignment, shape)
  const read = (pressure, wheel) => move.reading(idleScan(s, shape, { pressure, wheel }))
  assert.deepEqual(read(0.5, 0), { x: 0.5, offset: 0, value: 800 })
  assert.equal(read(0.5, 0.5).offset, 18)
  assert.equal(read(1, 1).value, 20000)
  s.update(assignment, 'on', 0)
  assert.equal(read(1, 1), undefined)
})

test('a drawing can scale a bipolar movement without guessing velocity', () => {
  const p = build('Weight')
  const part = addPart(p)
  const shape = processResponse(p, route(p, 'pressure', part.amp, 'level', 4))
  const key = processResponse(p, route(p, 'velocity', part.amp, 'pan', 12))
  const macro = addMod(p, 'macro', 'Pull', { value: 25 })
  const link = route(p, macro, part.amp, 'pitch', 8, shape, { scale: 1, viaAmount: 50 })
  const s = new Session(p)
  const controls = { pressure: 0.5 }
  assert.equal(idleScan(s, key, controls), undefined)
  const read = () => routeMotion(s, link, shape).reading(idleScan(s, shape, controls))
  assert.deepEqual(read(), { x: 0.5, value: -3, offset: -3 })
  s.update(s.byId.get(macro.id), 'value', 75)
  assert.deepEqual(read(), { x: 0.5, value: 3, offset: 3 })
})

test('an unknown Via waits for its note and preserves the sign of the sounding input', () => {
  const p = build('Touch')
  const part = addPart(p)
  const via = addMod(p, 'lfo', 'Depth', { rate: 9 })
  const link = route(p, 'pressure', part.amp, 'pitch', -8, via, { curve: 35, scale: 2 })
  const shape = processResponse(p, link)
  const s = new Session(p)
  const move = routeMotion(s, link, shape)
  const idle = idleScan(s, shape, { pressure: 0.25 })
  assert.equal(move.reading(idle), undefined)

  const live = engine(48000)
  live.message({ type: 'program', patch: p, restart: true })
  live.message({ type: 'on', id: 'a', key: 60, v: 110 })
  live.message({ type: 'keyPressure', id: 'a', value: 0.25 })
  const levels = []
  for (let i = 0; i < 12; ++i) {
    live.render(new Float32Array(512), new Float32Array(512))
    const { x, controls } = live.info()
    const pitch = controls[part.amp.id][fields.amp.indexOf('pitch')]
    const point = move.reading({ x: idle.x, read: (id) => x[id] })
    assert.ok(Math.abs(point.value - pitch) < 1e-6)
    levels.push(pitch)
  }
  assert.ok(Math.min(...levels) < 0 && Math.max(...levels) > 0)
})

test('depth and via show the contribution of the same route from either end', () => {
  const p = build('Press')
  const part = addPart(p)
  const lfo = addMod(p, 'lfo')
  const env = addMod(p, 'env')
  const link = route(p, lfo, part.amp, 'pitch', -8, env, { viaAmount: 30, curve: -17 })
  const s = new Session(p)
  for (const source of [lfo, env]) {
    const move = routeMotion(s, link, source)
    assert.equal(move.key, source === lfo ? 'amount' : 'viaAmount')
    assert.ok(move.secondary)
    const expected = (x, y) => -8 * math.response(link, x, y, true)
    for (const { level, main, other } of move.samples) {
      const top = source === lfo ? expected(level, 1) : expected(1, level)
      const base = source === lfo ? expected(level, 0) : expected(-1, level)
      assert.ok(Math.abs(main - top) < 1e-7)
      assert.ok(Math.abs(other - base) < 1e-7)
    }
    assert.ok(Math.abs(move.depth(move.edge(move.amount)) - move.amount) < 1e-8)
  }
})

test('Contour points can be set in destination units through bent or inverted depth', () => {
  const p = build('Response')
  const part = addPart(p)
  const filter = insert(p, part, 'filter', { cut: 440 })
  const drawing = addMod(p, 'contour')
  route(p, drawing, filter, 'cut', 24)
  const s = new Session(p)
  const link = s.p.links[0]
  const project = () => contourTarget(s, s.byId.get(drawing.id))
  for (const scale of [0, 1, 2]) {
    for (const amount of [-24, 18]) {
      Object.assign(link, { scale, amount, curve: -37 })
      const t = project()
      for (const pos of [0, 0.25, 0.7, 1]) assert.ok(Math.abs(pos - t.level(t.value(pos))) < 1e-9)
      assert.equal(t.level(t.low - 1), undefined)
      assert.equal(t.level(t.high + 1), undefined)
    }
  }
  Object.assign(link, { scale: 1, amount: 12, curve: 0 })
  assert.equal(project().value(0.5), 440)
  assert.ok(Math.abs(project().level(project().param.parse('A5')) - 1) < 1e-9)
  link.via = 'pressure'
  assert.equal(project(), undefined)
  link.via = ''
  route(s.p, drawing, part.amp, 'pitch', -4)
  assert.equal(project(), undefined)
})
