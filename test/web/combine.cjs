'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { engine, renderNote, math } = require('./setup.cjs')
const { operations, limits, fields, blendOperation } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const {
  addPart,
  addPad,
  addMod,
  route,
  multiplyVia,
  blendResponse,
  copyResponse,
  pasteResponse
} = require('../../src/editor/model/compose.js')
const { validate, media } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')
const { blendChoice, scalingChoice } = require('../../src/editor/model/choices.js')
const { copy, write } = require('../../src/editor/model/patch.js')
const { sourceRange, reach, available } = require('../../src/editor/model/assignment.js')
const { copyParts, paste } = require('../../src/editor/model/transfer.js')

function strike() {
  const p = build('Strike')
  const part = addPart(p, 'osc', 'Strike', '', { shape: 0, level: 7 }, { wait: 13, duration: 145 })
  return { p, part, source: part.sources[0] }
}

function note(p, velocity = 73) {
  return renderNote(validate(p), { frames: 9600, keys: [51, 65], velocity, gate: 6592 })
}

function play(p) {
  const a = engine(48000)
  a.message({ type: 'program', patch: validate(p), restart: true })
  a.message({ type: 'on', key: 55, v: 127, id: 'note' })
  return (m, key, value) => {
    if (m) a.message({ type: 'panel', changes: [{ id: m.id, key, value, scope: '' }] })
    a.render(new Float32Array(128), new Float32Array(128))
    return a.info()
  }
}

test('The signed operations agree with their meters during playback', () => {
  const { p, source } = strike()
  const m = addMod(p, 'combine', 'Mix', { left: -75, right: 50 })
  route(p, m, source, 'level', 60)
  const read = play(p)
  const values = {
    add: -0.25,
    multiply: -0.375,
    subtract: -1,
    lower: -0.75,
    higher: 0.5,
    blend: -0.125
  }
  for (const [i, name] of Object.keys(operations).entries()) {
    m.operation = i
    assert.equal(math.combine(m), values[name])
    assert.equal(read(m, 'operation', i).x[m.id], values[name])
  }
  read(m, 'operation', 0)
  assert.equal(read(m, 'on', 0).x[m.id], 0)
  assert.equal(read(m, 'on', 1).x[m.id], values.add)
})

test('Blend follows the whole control and keeps its assignment when switching operations', () => {
  const { p, source } = strike()
  const m = addMod(p, 'combine', 'Hand', { operation: blendOperation, left: -75, right: 50 })
  const dial = addMod(p, 'macro', 'Turn', { value: 0 })
  const control = route(p, dial, m, 'mix')
  assert.deepEqual([control.amount, control.scale], [50, 1])
  route(p, m, source, 'level', 72)
  const s = new Session(p)
  const read = play(p)
  const current = s.byId.get(m.id)
  for (const [value, expected] of [
    [0, -0.75],
    [50, -0.125],
    [100, 0.5]
  ]) {
    s.update(s.byId.get(dial.id), 'value', value)
    assert.equal(read(dial, 'value', value).x[m.id], expected)
    assert.deepEqual(sourceRange(s, current), [expected, expected])
  }
  s.update(current, 'operation', 0)
  assert.equal(available(s, current, 'mix'), false)
  assert.equal(read(m, 'operation', 0).x[m.id], -0.25)
  s.update(current, 'operation', blendOperation)
  assert.equal(available(s, current, 'mix'), true)
  assert.deepEqual(sourceRange(s, current), [0.5, 0.5])
  assert.equal(read(m, 'operation', blendOperation).x[m.id], 0.5)
})

test('Blend estimates both ends of a moving balance, including reverse travel', () => {
  for (const [mix, from, amount, scale] of [
    [0, 'wheel', 100, 0],
    [50, 'pressure', 50, 1],
    [50, 'lfo', 50, 0],
    [100, 'lfo', -100, 1]
  ]) {
    const { p } = strike()
    const m = addMod(p, 'combine', 'Cross', {
      operation: blendOperation,
      left: 75,
      right: -25,
      mix
    })
    const input = route(p, from === 'lfo' ? addMod(p, 'lfo', 'Cycle') : from, m, 'mix')
    assert.deepEqual([input.amount, input.scale], [amount, scale])
    const s = new Session(p)
    assert.deepEqual(sourceRange(s, s.byId.get(m.id)), [-0.25, 0.75])
  }
})

test('A combination saved before Blend opens with the original sound', () => {
  const { p, source } = strike()
  const m = addMod(p, 'combine', 'Sum', { left: 24, right: -13 })
  route(p, m, source, 'level', 72)
  const expected = note(p)
  delete m.mix
  const { patch } = media.open(p)
  assert.equal(patch.mods[0].mix, 50)
  assert.deepEqual(note(patch), expected)
})

test('Blend with a second movement preserves the response, both drum strokes and the host slot', () => {
  for (const signed of [false, true]) {
    const p = build('Hands', 'Drum')
    const pad = addPad(p, 'Rim', 42)
    const part = addPart(p, 'osc', 'Body', pad.id)
    const wave = addMod(p, 'lfo', 'Wave', { rate: 14 })
    const output = route(p, signed ? wave : 'velocity', part.amp, 'pitch', 4, 'key', { curve: 42 })
    write(p, output, 'scale', 2, pad.id + 'B')
    write(p, output, 'amount', -8, pad.id + 'B')
    p.automation = [output.id + '.curve']
    const render = (patch) =>
      [false, true].map((alt) =>
        renderNote(validate(patch), { keys: [42], frames: 4096, pad: pad.id, velocity: 87, alt })
      )
    const s = new Session(p)
    const choice = (balance) => blendChoice(s, output, signed ? 'velocity' : wave.id, balance)
    const before = render(p)
    assert.notDeepEqual(...before)
    const preview = choice(62).hear()
    assert.deepEqual(s.p, p)
    const blend = choice(62).commit()
    assert.deepEqual(s.p, preview.patch)
    assert.equal(s.byId.get(output.id).from, blend.id)
    assert.deepEqual(s.p.automation, p.automation)
    assert.notDeepEqual(render(s.p), before)
    s.update(blend, 'mix', 0)
    assert.deepEqual(render(s.p), before)
    s.undo()
    s.undo()
    assert.deepEqual(s.p, p)
  }
})

test('Blend keeps simple positive inputs readable and blocks feedback before adding a movement', () => {
  const { p, source } = strike()
  const curve = addMod(p, 'contour', 'Arc')
  const out = route(p, curve, source, 'level', 72)
  const blend = blendResponse(p, out, 'wheel')
  assert.equal(blend.mix, 50)
  const from = p.links.filter((l) => l.to === blend.id)
  assert.deepEqual(
    from.map((l) => [l.from, l.key, l.scale]),
    [
      [curve.id, 'left', 0],
      ['wheel', 'right', 0]
    ]
  )
  const before = copy(p)
  assert.throws(() => blendResponse(p, from[0], blend.id), /back into itself/)
  assert.throws(() => blendResponse(p, out, blend.id), /second source/)
  assert.deepEqual(p, before)
})

test('Several connections sum before limiting. A nested combination follows its inputs in any order', () => {
  const { p, source } = strike()
  const first = addMod(p, 'combine', 'Sum', { left: 40, right: 5 })
  const depth = addMod(p, 'macro', 'Depth', { value: 80 })
  const second = addMod(p, 'combine', 'Difference', {
    operation: Object.keys(operations).indexOf('subtract'),
    right: 75
  })
  route(p, 'velocity', first, 'left', 100)
  route(p, depth, first, 'left', -75)
  const secondInput = route(p, first, second, 'left')
  assert.equal(secondInput.amount, 100)
  route(p, second, source, 'level', 40)
  const read = play(p)
  const info = read()
  assert.equal(info.controls[first.id][fields.combine.indexOf('left')], 80)
  assert.ok(Math.abs(info.x[second.id] - 0.1) < 1e-10)
  assert.equal(read(depth, 'value', 0).x[second.id], 0.25)
  assert.equal(read(first, 'on', 0).x[second.id], -0.75)
  const expected = note(p)
  p.mods.reverse()
  p.links.reverse()
  assert.deepEqual(note(p), expected)

  assert.throws(() => route(p, 'pressure', first, 'right', 80, second), /back into itself/)
  const feedback = copy(p)
  Object.assign(
    feedback.links.find((l) => l.to === first.id),
    { via: second.id, on: 0 }
  )
  assert.throws(() => validate(feedback), /routing/i)
})

test('Listening to another depth source leaves the route and the next module id untouched', () => {
  const { p, source } = strike()
  const depth = addMod(p, 'macro', 'Depth', { value: 25 })
  const output = route(p, 'velocity', source, 'level', 81, depth, { curve: -26, viaAmount: 78 })
  const s = new Session(p)
  const heard = note(p)
  const unscaled = scalingChoice(s, output, '').hear()
  assert.notDeepEqual(note(unscaled.patch), heard)
  assert.deepEqual(unscaled.patch.links[0], { ...output, via: '' })
  for (const multiply of [false, true]) {
    const change = scalingChoice(s, output, 'velocity', multiply)
    const preview = change.hear()
    assert.notDeepEqual(note(preview.patch), heard)
    assert.deepEqual(s.p, p)
    change.commit()
    assert.deepEqual(s.p, preview.patch)
    s.undo()
    assert.deepEqual(s.p, p)
  }
})

test('Multiplying a Via keeps the original response and can be undone in one step', () => {
  const { p, source } = strike()
  const env = addMod(p, 'contour', 'Rise', { time: 88, clock: 1 })
  const output = route(p, env, source, 'level', 88, 'velocity', { curve: 43, viaAmount: 77 })
  const s = new Session(p)
  const before = note(s.p)
  const product = s.edit('Add depth', (patch) => multiplyVia(patch, s.byId.get(output.id)))
  assert.deepEqual(note(s.p), before)
  const macro = s.p.mods.find((m) => m.kind === 'macro')
  assert.equal(macro.value, 100)
  assert.deepEqual(sourceRange(s, product), [0, 1])
  assert.deepEqual(reach(s, s.byId.get(output.id)), [7, 95])
  s.undo()
  assert.deepEqual(s.p, p)
  s.undo(true)
  s.update(s.byId.get(macro.id), 'value', 50)
  assert.notDeepEqual(note(s.p), before)
  assert.deepEqual(sourceRange(s, s.byId.get(product.id)), [0, 0.5])
  assert.equal(reach(s, s.byId.get(output.id))[1], 7 + 88 * (1 - 0.5 * 0.77))
})

test('Combining a shape as Via respects delayed parts, clock changes and borrowed parts', () => {
  const { p, part, source } = strike()
  const shape = addMod(p, 'env', 'Fall', { a: 40, d: 120, s: 17, clock: 1 })
  const link = route(p, 'velocity', source, 'level', 81, shape)
  const direct = copy(p)
  multiplyVia(p, link)
  multiplyVia(p, link)
  const expected = note(direct)
  assert.deepEqual(note(p), expected)
  const read = play(p)
  for (let i = 0; i < 8; i++) read()
  const level = () => read().controls[source.id][fields.osc.indexOf('level')]
  const delayed = level()
  read(shape, 'clock', 0)
  assert.ok(level() > delayed + 20)
  shape.clock = direct.mods[0].clock = 0
  assert.deepEqual(note(p), note(direct))

  const next = strike()
  pasteResponse(next.p, copyResponse(p, link), next.source, 'level')
  assert.deepEqual(note(next.p), note(p))
  const kit = build('Borrow', 'Drum')
  const pad = addPad(kit, 'Edge', 48)
  const drum = paste(kit, copyParts(p, [part]), pad.id)
  assert.equal(kit.mods.length, p.mods.length)
  assert.equal(kit.links.length, p.links.length)
  const other = build('Back')
  paste(other, copyParts(validate(kit), [drum]))
  assert.deepEqual(note(other), note(p))
})

test('Shared inputs remain bounded through a full bank of part-clock combinations', () => {
  const { p, source } = strike()
  let last = addMod(p, 'env', 'Local', { clock: 1 })
  const direct = copy(p)
  route(direct, last, direct.parts[0].sources[0], 'level', 80)
  while (p.mods.length < limits.modulators) {
    const next = addMod(p, 'combine')
    for (const key of ['left', 'right']) route(p, last, next, key, 50)
    last = next
  }
  const l = route(p, last, source, 'level', 80)
  const s = new Session(p)
  assert.deepEqual(reach(s, s.byId.get(l.id)), [7, 87])
  assert.deepEqual(note(s.p), note(direct))
})
