'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { engine, renderNote } = require('./setup.cjs')
const { fields } = require('../../src/knf/patch/catalog.js')
const {
  addPart,
  addMod,
  route,
  copyResponse,
  pasteResponse
} = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { validate } = require('../../src/editor/model/material.js')
const {
  blockedSources,
  separate,
  copyMovement,
  pasteMovement
} = require('../../src/editor/model/movements.js')
const { copy } = require('../../src/editor/model/patch.js')
const { clean } = require('../../src/editor/model/cleanup.js')
const { sourceRange } = require('../../src/editor/model/assignment.js')
const { Session } = require('../../src/editor/model/session.js')
const { localParts, copyParts, paste } = require('../../src/editor/model/transfer.js')

function sound() {
  const p = build('Rise')
  const part = addPart(
    p,
    'osc',
    'Bell',
    '',
    { shape: 0, width: 0, level: 4 },
    { a: 1, s: 100, r: 260 }
  )
  return { p, part, source: part.sources[0] }
}

function phrase(p) {
  return renderNote(validate(p), { frames: 15680, keys: [51, 65], gate: 9216 })
}

test('duplicating and pasting a macro give each copy its own host control', () => {
  const { p } = sound()
  const macro = addMod(p, 'macro', 'Open')
  const twin = separate(p, macro)
  const { source } = pasteMovement(p, copyMovement(p, macro.id))
  assert.deepEqual(p.automation, [macro.id, twin.id, source.id])
})

test('Key and part envelopes read their assigned times before shaping a note', () => {
  for (const kind of ['env', 'contour'])
    for (const clock of [0, 1]) {
      const { p, part, source } = sound()
      Object.assign(part.amp, { wait: 32, duration: 145 })
      const field = kind === 'env' ? 'a' : 'time'
      const shape = addMod(p, kind, 'Sweep', { [field]: 42, r: 66, clock })
      route(p, shape, source, 'level', 73)
      const macro = addMod(p, 'macro', 'Open', { value: 50 })
      const plain = phrase(p)
      route(p, macro, shape, field, 280)
      route(p, macro, shape, 'r', 90)

      const played = phrase(p)
      assert.notDeepEqual(played, plain)
      const fixed = copy(p)
      fixed.links.splice(1)
      Object.assign(fixed.mods[0], { [field]: 182, r: 111 })
      assert.deepEqual(played, phrase(fixed))
      p.mods.reverse()
      p.links.reverse()
      assert.deepEqual(played, phrase(p))
    }
})

function movement() {
  const { p, part, source } = sound()
  const shape = addMod(p, 'env', 'Shape', { a: 12, s: 60, clock: 1 })
  const input = addMod(p, 'contour', 'Curve', { time: 251, mode: 0 })
  const dial = addMod(p, 'macro', 'Depth', { value: 50 })

  const level = route(p, shape, source, 'level', 74)
  const time = route(p, 'velocity', shape, 'a', 327, input)
  route(p, dial, input, 'time', 210)
  return { p, part, source, shape, input, dial, level, time }
}

test('A depth source can have its own controls. Live edits and meters use the resolved timing', () => {
  const { p, input, dial, shape, time } = movement()
  const note = phrase(p)
  const bypass = copy(p)
  bypass.links.find((l) => l.id === time.id).via = ''
  assert.notDeepEqual(note, phrase(bypass))
  p.mods.reverse()
  assert.deepEqual(note, phrase(p))

  const a = engine(48000)
  a.message({ type: 'program', patch: p, restart: true })
  a.message({ type: 'on', key: 55, v: 127, id: 'note' })
  const run = () => {
    a.render(new Float32Array(128), new Float32Array(128))
    return a.info().controls
  }
  const travel = fields.contour.indexOf('time')
  const initial = run()
  assert.equal(initial[input.id][travel], 356)
  assert.ok(initial[shape.id][fields.env.indexOf('a')] > 12)
  a.message({ type: 'panel', changes: [{ id: dial.id, key: 'value', value: 100, scope: '' }] })
  assert.equal(run()[input.id][travel], 461)
})

test('Feedback through a source or its depth is blocked, even when the connection is off', () => {
  const { p, shape, input, dial } = movement()
  const excluded = blockedSources(p, input)
  assert.ok(excluded.has(shape.id) && excluded.has(input.id) && !excluded.has(dial.id))
  assert.throws(() => route(p, shape, input, 'time', 20), /back into itself/)
  assert.throws(() => route(p, 'key', input, 'time', 20, shape), /back into itself/)
  assert.throws(() => route(p, shape, shape, 'a', 20), /back into itself/)
  validate(p)
  for (const field of ['from', 'via']) {
    const imported = copy(p)
    Object.assign(imported.links.at(-1), { [field]: shape.id, on: 0 })
    assert.throws(() => validate(imported), /routing/i)
  }
})

test('A borrowed part or copied response carries each upstream controller once', () => {
  const { p, part, level } = movement()
  const unused = addMod(p, 'env', 'Unused')
  route(p, 'pressure', unused, 'r', 52)
  const borrowed = build('Borrow')
  const data = copyParts(p, [part])
  paste(borrowed, data)
  assert.deepEqual(
    borrowed.mods.map((m) => m.name),
    ['Shape', 'Curve', 'Depth']
  )
  assert.equal(borrowed.links.length, 3)
  assert.deepEqual(phrase(borrowed), phrase(p))

  const next = sound()
  const response = copyResponse(p, level)
  pasteResponse(next.p, response, next.source, 'level')
  assert.equal(next.p.mods.length, 3)
  assert.deepEqual(phrase(next.p), phrase(p))
  paste(p, data, '', true)
  assert.equal(p.mods.length, 4)
  assert.equal(p.links.length, 5)
  validate(p)
})

test('Separating one envelope keeps its inputs and leaves the other routes alone', () => {
  const { p, shape, input, level } = movement()
  const clone = separate(p, shape)
  level.from = clone.id
  const copied = p.links.filter((l) => l.to === clone.id)
  assert.equal(copied.length, 1)
  assert.equal(copied[0].via, input.id)
  assert.equal(p.links.filter((l) => l.to === shape.id).length, 1)
  const original = phrase(p)
  shape.a = 900
  assert.deepEqual(original, phrase(p))
  clone.a = 900
  assert.notDeepEqual(original, phrase(p))
})

test('Duplicating a source shares its inputs. A pasted source owns its complete response', () => {
  const { p, shape, input } = movement()
  const clip = copyMovement(p, shape.id)
  const twin = separate(p, shape)
  assert.equal(p.links.find((l) => l.to === twin.id).via, input.id)
  input.time = 112
  for (const q of [p, sound().p]) {
    const before = q.mods.length
    const { source } = pasteMovement(q, clip)
    assert.equal(q.mods.length - before, 3)
    const next = q.links.find((l) => l.to === source.id)
    const shapeInput = q.mods.find((m) => m.id === next.via)
    assert.notEqual(shapeInput, input)
    assert.equal(shapeInput.time, 251)
    assert.equal(q.links.filter((l) => l.to === shapeInput.id).length, 1)
    shapeInput.time = 501
    validate(q)
  }
})

test('A follower moves with its input and never attaches to an unrelated part on paste', () => {
  const { p, part, source } = sound()
  const strike = addPart(p, 'noise', 'Tap')
  const motion = addMod(p, 'follower', 'Shape', { listen: strike.id })
  route(p, motion, source, 'level', 60)

  const { p: other } = sound()
  assert.equal(addPart(other, 'osc').id, strike.id)
  paste(other, copyParts(p, [part]))
  const loose = other.mods[0]
  assert.equal(loose.listen, undefined)
  assert.deepEqual(sourceRange(null, loose), [0, 0])
  validate(other)

  paste(p, copyParts(p, [part, strike]))
  assert.equal(p.mods.at(-1).listen, p.parts.at(-1).id)
  paste(p, localParts(p, [part]))
  assert.equal(p.mods.at(-1).listen, strike.id)
  const duplicate = separate(p, motion)
  assert.equal(duplicate.listen, strike.id)
  assert.equal(pasteMovement(p, copyMovement(p, motion.id)).source.listen, undefined)
  validate(p)

  p.parts.splice(1, 1)
  assert.throws(() => validate(p))
  clean(p)
  assert.equal(duplicate.listen, undefined)
  assert.equal(motion.listen, undefined)
  assert.deepEqual(sourceRange(null, p.mods[1]), [0, 1])
  validate(p)
})

test('New followers pick up the target part and undo restores the input', () => {
  const { p, part } = sound()
  const lead = addPart(p, 'osc', 'Lead')
  const updates = []
  const s = new Session(p, (type, data) => {
    if (type === 'structure') updates.push(data.edits)
  })
  const link = s.addModulation('follower', lead.amp.id, 'level')
  const motion = s.byId.get(link.from)
  assert.equal(motion.listen, lead.id)
  s.edit('Change input', () => {
    motion.listen = part.id
  })
  assert.equal(s.byId.get(link.from).listen, part.id)
  assert.equal(updates.at(-1), null)
  s.undo()
  assert.equal(s.byId.get(link.from).listen, lead.id)
})
