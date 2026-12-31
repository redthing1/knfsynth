'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const {
  contourModes,
  hitClocks,
  stepCells,
  lfoRates,
  songClock
} = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addMod, route } = require('../../src/editor/model/compose.js')
const {
  stepShape,
  fitShape,
  sampleCurve,
  drawRow
} = require('../../src/editor/model/step_shape.js')
const { beatShapeChoice } = require('../../src/editor/model/beat_shape.js')
const { stepScale } = require('../../src/editor/model/step_scale.js')
const { drawingChoice } = require('../../src/editor/model/choices.js')
const { copyMovement } = require('../../src/editor/model/movements.js')
const { Session } = require('../../src/editor/model/session.js')

function phrase() {
  const p = build('Phrase')
  const part = addPart(p)
  const curve = addMod(p, 'contour', 'Reach')
  const row = addMod(p, 'steps', 'Board', {
    slots: 5,
    clock: hitClocks.steps.beat,
    swing: 32,
    offset1: 0,
    offset2: 75,
    offset3: 96,
    offset4: 13,
    offset5: 42
  })
  const clip = copyMovement(p, row.id)
  clip.shape = stepShape(row)
  return { p, part, row, clip, curve }
}

const mode = (name) => Object.keys(contourModes).indexOf(name)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)

test('a swung row fits between the loop markers and comes back on the same beats', () => {
  const { row, clip, curve } = phrase()
  const before = structuredClone(curve.line)
  for (const name of ['loop', 'bounce', 'hold', 'scan']) {
    const target = { ...curve, mode: mode(name) }
    const line = drawRow(target, clip)
    const repeats = name === 'loop' || name === 'bounce'
    const first = repeats ? before.loop : 0
    const start = before.held[first].at
    assert.deepEqual(curve.line, before)
    assert.deepEqual(line.release, before.release)
    assert.deepEqual(line.held.slice(0, first), before.held.slice(0, first))
    assert.deepEqual(line.held[first], { ...before.held[first], level: 0 })
    if (repeats) assert.equal(line.loop, first)
    const span = name === 'loop' ? 5.32 : 4
    near(line.held[first + 1].at, start + ((1 - start) * 1.32) / span)
    near(line.held.at(-1).level, name === 'loop' ? 0 : 0.42)
    const shape = sampleCurve({ ...target, line }, row)
    const sampled = fitShape(row.kind, shape)
    for (const key of stepCells.slice(0, row.slots)) near(sampled[key], row[key])
  }
})

test('a short loop never drops a point to squeeze in a row', () => {
  const { curve, clip } = phrase()
  curve.mode = mode('loop')
  curve.line.held[curve.line.loop].at = 0.99998
  assert.equal(drawRow(curve, clip), undefined)
})

test('a bent sweep becomes notes on an inverted ruler without changing the player', () => {
  const { p, curve, part } = phrase()
  curve.mode = mode('hold')
  curve.line.held = [
    { at: 0, level: 0 },
    { at: 1, level: 1, bend: 64 }
  ]
  curve.line.loop = 0
  const move = addMod(p, 'variation', 'Notes', { slots: 5, order: 1 })
  const pitch = route(p, move, part.sources[0], 'pitch', -12)
  const s = new Session(p)
  const before = structuredClone(s.p)
  const target = s.byId.get(move.id)
  const scale = stepScale(s, s.byId.get(pitch.id))
  const shape = sampleCurve(curve, target)
  const mid = math.traceContour(curve, (sample) => sample(curve.time / 2, curve.time))
  near(shape.heights[2], mid * 200 - 100)
  assert.ok(Math.abs(shape.heights[2]) > 20)
  const values = fitShape(target.kind, shape, scale)
  near(scale.semitones(values.offset1), -12)
  near(scale.semitones(values.offset3), Math.round(mid * 24 - 12))
  near(scale.semitones(values.offset5), 12)
  const { choice } = drawingChoice(s, target, 'Sample curve', values)
  const trial = choice.hear()
  assert.deepEqual(s.p, before)
  choice.commit()
  assert.deepEqual(s.p, trial.patch)
  assert.equal(s.byId.get(move.id).order, 1)
  assert.deepEqual(s.p.links, before.links)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('pasting into a contour previews the whole edit and hides an identical curve', () => {
  const { p, clip, curve } = phrase()
  const s = new Session(p)
  const before = structuredClone(s.p)
  const paste = () => {
    const target = s.byId.get(curve.id)
    return drawingChoice(s, target, 'Paste into loop', { line: drawRow(target, clip) })
  }
  const { choice } = paste()
  const trial = choice.hear()
  assert.deepEqual(s.p, before)
  choice.commit()
  assert.deepEqual(s.p, trial.patch)
  assert.equal(paste().current, true)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('convert a shifted, swung row in place and keep its outputs and Via connections', () => {
  const { p, row, part } = phrase()
  row.shift = -1
  row.division = Object.keys(lfoRates).indexOf('1/8T')
  route(p, row, part.amp, 'level', 7)
  route(p, 'pressure', part.sources[0], 'pitch', 3, row)
  const s = new Session(p)
  const before = structuredClone(s.p)
  const plan = () => beatShapeChoice(s, s.byId.get(row.id)).choice
  const trial = plan().hear()
  assert.deepEqual(s.p, before)
  const curve = plan().commit()
  assert.deepEqual(s.p, trial.patch)
  assert.deepEqual(s.p.links, before.links)
  assert.equal(curve.name, row.name)
  assert.equal(curve.clock, songClock)
  assert.equal(curve.line.held.length, 11)
  near(curve.line.held[0].level, 0.75)
  near(curve.line.held[5].at, 0.532)
  near(curve.line.held[6].at, 0.6)
  const back = plan().commit()
  assert.equal(back.division, row.division)
  assert.equal(back.slots, 5)
  assert.equal(back.swing, 32)
  for (const [i, y] of [75, 96, 13, 42, 0].entries()) near(back[stepCells[i]], y)
  s.undo()
  s.byId.get(row.id).line.held[6].level = 0.25
  const edited = plan().commit()
  assert.equal(edited.slots, 10)
  near(edited.offset7, 25)
  s.undo()
  s.undo()
  assert.deepEqual(s.p, before)
})

test('sample the whole bounce and keep the loop length', () => {
  const { p, curve } = phrase()
  Object.assign(curve, { clock: songClock, mode: mode('bounce'), sync: 1, time: 500 })
  curve.line.held = [
    { at: 0, level: 0 },
    { at: 1, level: 1 }
  ]
  curve.line.loop = 0
  const s = new Session(p)
  const grid = beatShapeChoice(s, s.byId.get(curve.id)).choice.commit()
  assert.equal(grid.slots, 8)
  assert.equal(grid.clock, hitClocks.steps.beat)
  assert.deepEqual(
    stepCells.slice(0, 8).map((k) => grid[k]),
    [0, 25, 50, 75, 100, 75, 50, 25]
  )
})

test('conversion never discards a connection, a published knob or a one-off attack', () => {
  const { p, row, curve } = phrase()
  curve.mode = mode('loop')
  curve.clock = songClock
  curve.sync = 1
  curve.time = 1000
  const s = new Session(p)
  assert.equal(beatShapeChoice(s, curve), undefined)
  s.p.views = [{ name: 'Play', fields: [row.id + '.swing'] }]
  assert.equal(beatShapeChoice(s, row), undefined)
  s.p.views = []
  s.p.automation = [row.id + '.offset1']
  assert.equal(beatShapeChoice(s, row), undefined)
  s.p.automation = []
  route(s.p, 'wheel', row, 'shift', 2)
  assert.equal(beatShapeChoice(s, row), undefined)
})
