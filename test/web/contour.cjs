'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { math, renderNote, engine } = require('./setup.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addMod, route } = require('../../src/editor/model/compose.js')
const { contour } = require('../../src/editor/model/contour.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')
const { copy } = require('../../src/editor/model/patch.js')
const { copyParts, paste } = require('../../src/editor/model/transfer.js')

function strike() {
  const patch = build('Bar')
  const part = addPart(patch, 'osc', 'Body', '', { shape: 0 }, { length: 112, r: 70 })
  const mod = addMod(patch, 'contour', 'Bend', { clock: 1, time: 48, r: 48 })
  route(patch, mod, part.sources[0], 'pitch', 12)
  route(patch, 'velocity', part.amp, 'level', 4, mod)
  return { patch, part, mod }
}

test('a held passage can bend both ways and the exit starts at the current level', () => {
  const { mod } = strike()
  for (const mode of [0, 1, 2]) {
    mod.mode = mode
    math.traceContour(mod, (level) => {
      for (const gate of [0, 1, 24, 60, 100, 170, 5473]) {
        const initial = level(gate, Infinity)
        assert.equal(level(gate, gate), initial)
        assert.ok(Math.abs(level(gate + 1e-8, gate) - initial) < 1e-7)
        assert.equal(level(gate + mod.r, gate), 0)
      }
      const end = contour.point(mod, 'held', mod.line.held.length - 1)
      assert.equal(level(mod.time, Infinity), end.level)
    })
  }
})

test('freeze keeps the point reached on lift, even halfway back through a loop', () => {
  const { patch, mod } = strike()
  const drawing = copy(mod.line)
  mod.lift = 1
  for (const mode of [0, 1, 2]) {
    mod.mode = mode
    math.traceContour(mod, (level) => {
      for (const gate of [6, 28, 61, 102]) {
        const held = level(gate, Infinity)
        assert.equal(level(gate + 2, gate), held)
        assert.equal(level(gate + 1000, gate), held)
      }
    })
  }
  const saved = media.open(patch).patch.mods[0]
  assert.equal(saved.lift, 1)
  assert.deepEqual(saved.line, drawing)
  delete mod.lift
  assert.equal(media.open(patch).patch.mods[0].lift, 0)
})

test('a contour follows part time through a delayed onset and a key-up trigger', () => {
  const { patch, part, mod } = strike()
  const hit = (delay, release = false) => {
    part.amp.wait = delay
    part.amp.gate = +release
    const frame = 48 * (delay + (release ? 16 : 0))
    const audio = renderNote(patch, { keys: [60], frames: frame + 9600, gate: 16 * 48 })
    assert.ok(audio.subarray(0, frame).every((x) => x === 0))
    return audio.subarray(frame)
  }
  const direct = hit(0)
  assert.ok(direct.some((x) => Math.abs(x) > 0.05))
  const distance = (audio) => Math.max(...audio.map((sample, i) => Math.abs(sample - direct[i])))
  assert.ok(distance(hit(32)) < 1e-7)
  assert.ok(distance(hit(16, true)) < 1e-7)
  mod.clock = 0
  assert.ok(distance(hit(32)) > 0.1)
})

test('a drawing moves with its part and a linked endpoint still has one owner', () => {
  const { patch, part, mod } = strike()
  mod.mode = 2
  const { line } = mod
  const original = line.held[line.loop]
  contour.insert(line, 'held', 0.33, 0.35)
  assert.equal(line.held[line.loop], original)
  contour.remove(line, contour.point(mod, 'held', 2))
  assert.equal(line.held[line.loop], original)

  const end = contour.point(mod, 'held', line.held.length - 1)
  contour.move(line, end, 0.85, 0.42)
  assert.equal(original.level, 0.42)
  assert.equal(line.held.at(-1).at, 1)

  const other = build('Borrow')
  paste(other, copyParts(patch, [part]))
  validate(other)
  assert.equal(other.mods.length, 1)
  assert.deepEqual(other.mods[0].line, line)
  assert.notEqual(other.mods[0].line, line)
  const session = new Session(other)
  session.reshape(session.p.mods[0], (shape) => contour.insert(shape, 'release', 0.6, 0.76))
  session.undo()
  assert.deepEqual(session.p.mods[0].line, line)
  session.undo(true)
  assert.equal(session.p.mods[0].line.release.length, 2)
})

test('an edit changes a sounding contour without restriking the note', () => {
  const { patch, mod } = strike()
  const live = engine(48000)
  live.message({ type: 'program', patch, restart: true })
  live.message({ type: 'on', key: 65, id: 'tone', v: 111 })
  const block = () => live.render(new Float32Array(512), new Float32Array(512))
  block()
  const before = live.info()
  const line = copy(mod.line)
  for (const p of line.held) p.level = 0.61
  live.message({ type: 'panel', changes: [{ id: mod.id, key: 'line', value: line }] })
  block()
  const after = live.info()
  assert.ok(before.age < after.age)
  assert.equal(after.count, 1)
  assert.ok(Math.abs(after.x[mod.id] - 0.61) < 1e-7)
})

test('malformed shapes cannot replace a working sound', () => {
  for (const change of [
    (l) => (l.held = []),
    (l) => (l.loop = -1),
    (l) => (l.loop = 3),
    (l) => (l.held[1].at = 0),
    (l) => (l.held[1].level = -1),
    (l) => (l.release = []),
    (l) => (l.release[0].at = 0.75),
    (l) => (l.release[0].bend = 101)
  ]) {
    const { patch, mod } = strike()
    change(mod.line)
    assert.throws(() => validate(patch), /Invalid contour/)
  }
})
