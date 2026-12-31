'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { filterEngines } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { Session } = require('../../src/editor/model/session.js')
const { filterInputChoice } = require('../../src/editor/model/choices.js')
const { copyParts, copyInsert, paste, pasteInsert } = require('../../src/editor/model/transfer.js')
const {
  addPart,
  addSource,
  insert,
  remove,
  route,
  replace
} = require('../../src/editor/model/compose.js')
const { chain } = require('../../src/editor/model/chain.js')
const { validate, media } = require('../../src/editor/model/material.js')
const { groups } = require('../../src/editor/model/groups.js')
const { inputsOf } = require('../../src/editor/model/oscillators.js')

function start(kind = 'transistor', before = false) {
  const p = build('Sidebands')
  const part = addPart(
    p,
    'osc',
    'Carrier',
    '',
    { shape: 2, width: 0, level: 58 },
    { a: 1, s: 100, wait: 17.1 }
  )
  const owner = before ? groups.addSources(p, part, [part.sources[0]]) : part
  const fx = insert(p, owner, kind, { cut: 789, q: 63 })
  const s = new Session(p)
  return { s, p: s.p, part: s.group[0], fx: s.byId.get(fx.id) }
}

test('One filter can borrow a silent source. Preview, commit, reopen and undo agree', () => {
  const { s, p, fx } = start()
  const choice = filterInputChoice(s, fx, 'new', -8.5)
  const original = play(p)()
  const trial = choice.hear()
  assert.equal(fx.driver, undefined)
  const op = choice.commit()
  assert.equal(fx.driver, op.id)
  assert.equal(fx.fm, -8.5)
  assert.equal(op.level, 0)
  assert.deepEqual(s.p, trial.patch)
  assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)
  assert.ok(difference(original.samples, play(s.p)().samples) > 0.01)
  s.undo()
  assert.deepEqual(play(s.p)().samples, original.samples)
})

test('The cutoff follows a signed audio input. Placement, amp delay and source pan leave its timing intact', () => {
  for (const kind of filterEngines) {
    for (const before of [true, false]) {
      const { p, s, fx } = start(kind, before)
      if (kind === 'rise') fx.lift = 0
      const dry = play(p)()
      const op = filterInputChoice(s, fx, 'new').commit()
      const high = play(p)(4800)
      const range = high.info().cutoff[fx.id]
      assert.ok(range.low * 48000 < 404 && range.high * 48000 > 1550, kind)
      op.pan = -100
      const left = play(p)(4800)
      assert.ok(difference(high.samples, left.samples) < 1e-6)
      fx.fm = -12
      const low = play(p)(4800)
      assert.ok(difference(low.samples, high.samples) > 0.003, kind)
      fx.fm = 0
      assert.ok(difference(dry.samples, play(p)().samples) < 1e-6, kind)
    }
  }
})

test('SVF keeps a dry return in phase during FM edits on a held key', () => {
  const { p, s, part, fx } = start('filter')
  const op = filterInputChoice(s, fx, 'new').commit()
  fx.fm = 0
  fx.cut = 4200
  const split = chain.split(p, fx)
  for (const lane of split.lanes) lane.level = 50
  const inline = () => ({ ...p, parts: [{ ...part, fx: [{ ...fx, mix: 50 }] }] })
  const direct = play(inline())
  const parallel = play(p)
  const compare = (frames) => {
    const a = direct(frames)
    const b = parallel(frames)
    assert.ok(difference(a.samples, b.samples) < 1e-7)
    return [a.post, b.post]
  }

  const outputs = compare(1537)
  const depth = () => math.filterStage(fx, [4000], 60, 48000).depth
  assert.equal(depth(), 0)
  for (const [amount, frames] of [
    [24, 213],
    [0, 71],
    [-12, 419]
  ]) {
    fx.fm = amount
    const changes = [{ id: fx.id, key: 'fm', value: amount }]
    for (const post of outputs) post({ type: 'panel', changes })
    assert.equal(depth(), Number(amount !== 0))
    compare(frames)
  }

  // unplug and reconnect the input without restarting the voice.
  for (const driver of [undefined, op.id]) {
    if (driver) fx.driver = driver
    else delete fx.driver
    outputs[0]({ type: 'program', patch: inline() })
    outputs[1]({ type: 'program', patch: p })
    assert.equal(depth(), Number(!!driver))
    compare(401)
  }
})

test('Rise meters the played cutoff after both the input and driver have moved it', () => {
  const { p, s, fx } = start('rise')
  fx.lift = 24
  const read = () => play(p)(4800).info().cutoff[fx.id]
  const base = fx.cut / 48000
  const played = read()
  const ceiling = math.riseLimit(fx.cut, fx.lift, 48000)
  assert.ok(played.high > 2 * base && played.high < ceiling / 48000)
  assert.ok(played.damping > 0)

  // the live response uses the damping at the same instant as the highest corner.
  const hz = played.high * 48000
  const peak = math.filterCurve(fx, [hz], 60, 48000, played)
  const still = math.filterCurve(fx, [fx.cut], 60, 48000)
  assert.ok(Math.hypot(...peak) < Math.hypot(...still) * 0.7)
  assert.ok(Math.abs(Math.hypot(...peak) * played.damping - 1) < 0.01)

  filterInputChoice(s, fx, 'new').commit()
  const driven = read()
  // the driver alone reaches an octave below the knob.
  assert.ok(driven.low > 0.55 * base && driven.low < base)
  assert.ok(driven.high > played.high)
})

test('Filter exchanges keep the input, including across a detour through a drive', () => {
  const { p, s, part, fx } = start()
  const op = filterInputChoice(s, fx, 'new').commit()
  fx.fm = -7.5
  const movement = route(p, 'pressure', fx, 'fm', 19)
  for (const kind of filterEngines) {
    replace(p, fx, 'drive')
    assert.equal(fx.driver, undefined)
    validate(p)
    replace(p, fx, kind)
    assert.equal(fx.driver, op.id)
    assert.equal(fx.fm, -7.5)
    assert.ok(p.links.includes(movement))
    validate(p)
  }
  const other = insert(p, part, 'sweep', { driver: op.id, fm: 9 })
  replace(p, fx, 'drive')
  remove(p, op)
  assert.equal(other.driver, undefined)
  replace(p, fx, 'edge')
  assert.equal(fx.driver, undefined)
  validate(p)
})

test('Borrowing a split copies a shared FM dependency once and silences the direct outputs', () => {
  const { p, s, fx, part } = start()
  const op = filterInputChoice(s, fx, 'new').commit()
  const mod = addSource(p, part, 'wave', { pitch: -12 }, op)
  const reference = addSource(p, part, 'osc')
  op.follows = reference.id
  op.level = 47
  route(p, 'wheel', op, 'level', 62)
  const paths = chain.split(p, fx)
  insert(p, paths.lanes[1], 'edge', { driver: op.id, fm: -7 })
  const bundle = copyInsert(p, paths)
  assert.equal(bundle.drivers.length, 3)
  const { p: other, part: destination } = start()
  assert.throws(() => pasteInsert(other, bundle, null))
  const branch = pasteInsert(other, bundle, destination)
  const input = branch.lanes[0].fx[0].driver
  assert.equal(branch.lanes[1].fx[0].driver, input)
  const copies = destination.sources.slice(1)
  assert.equal(copies.length, 3)
  assert.ok(copies.every((node) => node.level === 0))
  assert.ok(other.links.some((l) => l.to === input && l.key === 'level' && !l.on))
  const receiver = copies.find((node) => node.id === input)
  const inputs = inputsOf(destination, receiver)
  assert.ok(copies.some((node) => inputs.includes(node) && node.kind === mod.kind))
  assert.ok(copies.some((node) => node.id === receiver.follows))
  const copy = paste(other, copyParts(p, [part]))
  assert.equal(copy.fx[0].lanes[0].fx[0].driver, copy.sources[1].id)
  validate(other)
})

test('A shared effect or an effect on another part cannot take this note’s driver', () => {
  const { p, part, fx } = start()
  const other = addPart(p, 'osc', 'Other')
  fx.driver = other.sources[0].id
  assert.throws(() => validate(p))
  fx.driver = part.sources[0].id
  validate(p)
  p.bus.push(part.fx.pop())
  assert.throws(() => validate(p))
})
