'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { engine, library } = require('./setup.cjs')
const { fields } = require('../../src/knf/patch/catalog.js')
const { insert } = require('../../src/editor/model/compose.js')
const { HandMove, handChoice } = require('../../src/editor/model/hand.js')
const { address, copy, read, write } = require('../../src/editor/model/patch.js')
const { contourTarget } = require('../../src/editor/model/route_motion.js')
const { Session } = require('../../src/editor/model/session.js')

function drag(s, node, key, positions) {
  const hand = new HandMove(0)
  const control = { node, key }
  for (const [at, value] of positions) {
    control.value = value
    hand.sample(s, control, at)
    write(s.p, node, key, value, s.scopeFor(node))
  }
  s.lastMove = hand.end(positions.at(-1)[0])
  return handChoice(s, control)
}

test('keep a played cutoff sweep in pitch space with a pause and a change of direction', () => {
  const patch = library.get('init').open().patch
  insert(patch, patch.parts[0], 'filter').cut = 1600
  const s = new Session(patch)
  const filter = s.p.parts[0].fx[0]

  const sweep = Array.from({ length: 80 }, (_, i) => {
    const step = i + 1
    const octaves = Math.min(Math.max(-step / 8, -2, (step - 48) / 8), 2 - (step - 64) / 16)
    return [step * 8, 1600 * 2 ** octaves]
  })
  const plan = drag(s, filter, 'cut', sweep)
  const before = copy(s.p)
  const trial = plan.hear()
  assert.deepEqual(s.p, before)
  const [mod] = plan.commit()
  assert.deepEqual(s.p, trial.patch)
  assert.equal(filter.cut, 1600)
  assert.equal(mod.time, 640)
  assert.deepEqual(
    mod.line.held.map((n) => n.at),
    [0, 0.2, 0.4, 0.8, 1]
  )
  const target = contourTarget(s, mod)
  const values = mod.line.held.map((n) => Math.round(target.value(n.level)))
  assert.deepEqual(values, [1600, 400, 400, 6400, 3200])
  assert.ok(target.value(0) < target.value(1))

  const player = engine(48000)
  player.message({ type: 'program', patch: s.p, restart: true })
  player.message({ type: 'on', key: 48, v: 86, id: 'held' })
  for (const [, expected] of sweep.filter((_, i) => i % 8 === 7)) {
    const block = new Float32Array(64 * 48)
    player.render(block, block.slice())
    const cut = player.info().controls[filter.id][fields.filter.indexOf('cut')]
    assert.ok(Math.abs(cut / expected - 1) < 0.01)
  }
  s.undo()
  assert.deepEqual(s.p, before)
})

test('a stationary finger holds a value until the motion resumes, even on a round trip', () => {
  const s = new Session(library.get('init').open().patch)
  const amp = s.p.parts[0].amp
  const start = amp.level
  const plan = drag(s, amp, 'level', [
    [10, -9],
    [30, -18],
    [440, -14],
    [491, start]
  ])
  const [contour] = plan.commit()
  const { value } = contourTarget(s, contour)
  const held = contour.line.held
  const steady = held.filter((n) => Math.abs(value(n.level) + 18) < 1e-6)
  assert.ok(steady.at(-1).at - steady[0].at > 0.75)
  assert.equal(held[0].level, held.at(-1).level)
  assert.equal(amp.level, start)
})

test('keep a movement on one stroke or leave an existing override untouched', () => {
  for (const selected of ['B', '']) {
    const s = new Session(library.get('palm').open().patch)
    const { amp, pad } = s.p.parts[0]
    const side = pad + 'B'
    const start = amp.level
    if (!selected) write(s.p, amp, 'level', -11, side)
    s.select(pad, selected)
    const plan = drag(s, amp, 'level', [
      [35, -4],
      [80, -9],
      [130, -15]
    ])
    const trial = plan.hear()
    plan.commit()
    assert.deepEqual(s.p, trial.patch)
    const link = s.p.links.at(-1)
    assert.equal(amp.level, start)
    assert.equal(read(s.p, link, 'on', pad + 'A'), selected ? 0 : 1)
    assert.equal(read(s.p, link, 'on', side), selected ? 1 : 0)
    assert.equal(s.p.local[side][address(amp, 'level')], selected ? undefined : -11)
  }
})

test('a typed value or a cancelled drag never becomes a new movement', () => {
  const s = new Session(library.get('init').open().patch)
  const control = s.param(s.p.parts[0].amp, 'level')
  control.set(-12)
  assert.equal(handChoice(s, control), undefined)
  control.begin()
  control.started -= 250
  control.set(-22)
  control.end(true)
  assert.equal(control.value, -12)
  assert.equal(s.lastMove, undefined)
})

test('one plot keeps both curves together while the dial can take its own axis', () => {
  const patch = library.get('init').open().patch
  insert(patch, patch.parts[0], 'filter')
  const s = new Session(patch)
  const node = s.p.parts[0].fx[0]
  const cut = { node, key: 'cut' }
  const q = { node, key: 'q' }
  const original = copy(node)
  const move = new HandMove(0)
  function turn(p, at, value) {
    p.value = value
    move.sample(s, p, at)
    node[p.key] = value
  }
  turn(cut, 11, 1700)
  turn(q, 12, 44)
  turn(cut, 48, 920)
  turn(q, 53, 86)
  turn(cut, 75, 1850)
  turn(q, 105, 56)
  s.lastMove = move.end(169)

  const before = copy(s.p)
  const single = handChoice(s, q).hear().patch
  assert.equal(single.links.length, before.links.length + 1)
  assert.equal(single.links.at(-1).key, 'q')
  assert.equal(single.parts[0].fx[0].cut, 1850)

  const plan = handChoice(s, cut, true)
  const preview = plan.hear()
  const [pitch, peak] = plan.commit()
  assert.deepEqual(s.p, preview.patch)
  assert.deepEqual(node, original)
  assert.equal(pitch.time, 169)
  assert.equal(pitch.time, peak.time)
  assert.equal(contourTarget(s, pitch).param.key, 'cut')
  assert.equal(contourTarget(s, peak).param.key, 'q')
  assert.notDeepEqual(pitch.line.held, peak.line.held)
  s.undo()
  assert.deepEqual(s.p, before)
})
