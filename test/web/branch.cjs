'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { renderNote, library, engine: makePlayer } = require('./setup.cjs')
const { branch } = require('../../src/editor/model/branch.js')
const { addSource, route, insert } = require('../../src/editor/model/compose.js')
const { wireBetween, wiresFrom } = require('../../src/editor/model/oscillators.js')
const { validate } = require('../../src/editor/model/material.js')
const { incoming, copy } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { pasteSourceChoice } = require('../../src/editor/model/choices.js')
const { copySource } = require('../../src/editor/model/transfer.js')
const { media } = require('../../src/editor/model/material.js')
const { split, separate } = branch
const rms = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length)
const render = (p, keys = [48, 55]) => renderNote(p, { keys, velocity: 112, frames: 68000 })

test('The two sources sum to the original. Separating the upper range keeps the linear path and the echo', () => {
  const p = library.get('crowded').open().patch,
    b = p.parts[0],
    m = b.sources[0]
  const hiSend = b.sends.find((s) => s.from === m.id && s.outlet === 'band')
  const assignment = incoming(p, hiSend.id, 'level')[0]
  const initial = render(p)
  const shape = branch.split(p, b, m)
  assert.equal(shape.low, 0)
  assert.equal(m.top, 0)
  assert.equal(hiSend.from, shape.id)
  assert.equal(assignment, incoming(p, hiSend.id, 'level')[0])
  assert.ok(rms(initial, render(validate(p))) < 1e-7)
  const high = separate(p, b, shape)
  assert.equal(p.parts[1], high)
  assert.equal(high.sources[0], shape)
  assert.ok(high.sends.includes(hiSend))
  assert.ok(rms(initial, render(validate(p))) < 1e-7)
  const ring = incoming(p, shape.id, 'morph')[0].from
  assert.equal(ring, incoming(p, m.id, 'morph')[0].from)
  const a = copy(b)
  high.amp.a = 510
  assert.ok(rms(initial, render(p)) > 0.001)
  assert.deepEqual(b, a)
})

test('The split follows the carrier’s inputs including operators with audible direct signals', () => {
  const p = library.get('crowded').open().patch,
    b = p.parts[0],
    m = b.sources[0]
  const op = addSource(p, b, 'osc', { name: 'Buzz', ratio: 1.3 }, m, { link: 0, depth: 18 })
  op.level = 15
  route(p, 'velocity', op, 'level', 13)
  const extra = addSource(p, b, 'osc', { ratio: 0.36 }, op, { link: 1, depth: 3 })
  insert(p, b, 'drive', { drive: 8, mix: 100 })
  assert.ok(!branch.available(p, b, op).split)
  const before = render(p),
    ids = {}
  const hi = split(p, b, m, ids)
  assert.ok(rms(before, render(validate(p))) < 1e-7)
  assert.deepEqual(Object.values(ids), [m.id, op.id, extra.id])
  assert.deepEqual(branch.available(p, b, hi).nonlinear, ['Drive'])
  const part = separate(p, b, hi)
  assert.equal(part.sources.length, 3)
  assert.deepEqual(b.sources, [m, op, extra])
  assert.ok(rms(before, render(validate(p))) > 0.001)
})

test('Adding the second oscillator during held notes preserves oscillator phase and ringing filter state', () => {
  const p = library.get('crowded').open().patch,
    b = p.parts[0],
    m = b.sources[0]
  const voices = [makePlayer(48000), makePlayer(48000)]
  function block(n) {
    return voices.map((engine) => {
      const a = new Float32Array(n * 128),
        r = new Float32Array(128)
      for (let j = 0; j < n; j++) engine.render(a.subarray(128 * j, 128 * (j + 1)), r)
      return a
    })
  }
  for (const v of voices) {
    v.message({ type: 'program', patch: copy(p), restart: true })
    for (const key of [43, 53, 63]) v.message({ type: 'on', key, id: 'key' + key, v: 99 })
  }
  assert.equal(rms(...block(138)), 0)
  const phases = {}
  const upper = split(p, b, m, phases)
  voices[1].message({ type: 'program', patch: copy(p), phases })
  assert.ok(rms(...block(180)) < 1e-7)
  const filters = {}
  const part = separate(p, b, upper, filters)
  assert.deepEqual(filters, { [part.fx[0].id]: b.fx[0].id })
  voices[1].message({ type: 'program', patch: copy(p), phases: filters })
  assert.ok(rms(...block(240)) < 1e-7)
})

test('Moving a source is reversible. Its stale shape and power never bleed into the other stroke', () => {
  const s = new Session(library.get('emptyKit').open().patch),
    b = s.group[0]
  const m = addSource(s.p, b, 'wave', { top: 77 })
  s.refresh()
  s.select(s.pad, 'B')
  s.update(m, 'top', 47)
  s.reshape(m, (frames) => (frames[1][1] = 0.73))
  const original = copy(s.p)
  const high = s.edit('Split', (p) => split(p, b, m))
  assert.equal(s.val(m, 'top'), 0)
  assert.equal(s.val(high, 'top'), 47)
  assert.equal(high.top, 77)
  assert.equal(s.val(high, 'frames')[1][1], 0.73)
  s.edit('Separate', (p) => separate(p, b, high))
  validate(s.p)
  s.undo()
  s.undo()
  assert.deepEqual(s.p, original)
  s.undo(true)
  s.undo(true)
  validate(s.p)
})

test('a borrowed branch is local to one stroke, including its two audible paths', () => {
  const p = library.get('opaline').open().patch
  const from = p.parts[0]
  const root = from.sources[0]
  from.sources.reverse()
  const bundle = copySource(p, from, root)
  const frozen = copy(bundle)
  const s = new Session(library.get('latch').open().patch)
  const pad = s.padData
  s.select(pad.id, 'B')
  const part = s.group[0]
  const before = copy(s.p)
  const hit = (patch, alt) =>
    renderNote(patch, { frames: 20000, pad: pad.id, keys: [pad.key], alt })
  const add = pasteSourceChoice(s, part, bundle)
  const trial = add.hear().patch
  assert.deepEqual(s.p, before)
  assert.deepEqual(hit(trial, false), hit(before, false))
  assert.ok(rms(hit(before, true), hit(trial, true)) > 0.001)

  const carrier = add.commit()
  assert.deepEqual(s.p, trial)
  const [lip, edge, stem] = part.sources.slice(1)
  assert.equal(carrier, stem)
  assert.equal(stem.name, 'Stem')
  assert.ok(wireBetween(part, lip, stem))
  assert.ok(wireBetween(part, edge, stem))
  assert.ok(lip.level > 0)
  assert.equal(part.fx.length, before.parts[0].fx.length)
  assert.deepEqual(part.amp, before.parts[0].amp)
  assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)
  assert.deepEqual(bundle, frozen)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('repurposing a mixed branch as FM leaves its direct assignments available but silent', () => {
  const p = library.get('opaline').open().patch
  const b = p.parts[0],
    stem = b.sources[0],
    lip = b.sources[2]
  route(p, 'velocity', lip, 'level', 43)
  const original = copySource(p, b, stem)
  const s = new Session(library.get('init').open().patch)
  const part = s.group[0],
    target = part.sources[0]
  const before = render(s.p)
  const choice = pasteSourceChoice(s, part, original, { target, mode: 1, depth: 13 })
  const preview = choice.hear().patch
  const driver = choice.commit()
  assert.deepEqual(s.p, preview)
  const wire = wireBetween(part, driver, target)
  assert.equal(wire.link, 1)
  assert.equal(wire.depth, 13)
  assert.ok(rms(before, render(s.p)) > 1e-4)
  for (const op of part.sources.slice(1)) assert.equal(op.level, 0)
  const links = incoming(s.p, part.sources.at(-1).id, 'level')
  assert.equal(links.length, 1)
  assert.equal(links[0].on, 0)
  wire.depth = 0
  assert.ok(rms(before, render(validate(s.p))) < 1e-7)
})

test('an isolated operator leaves its old receiver behind and is audible through the mixer', () => {
  const p = library.get('flume').open().patch
  const b = p.parts[0],
    input = b.sources[1]
  const [wire] = wiresFrom(b, input)
  assert.ok(wire.to)
  const bundle = copySource(p, b, input)
  const s = new Session(library.get('lilt').open().patch)
  assert.equal(s.group[0].sources[0].id, wire.to)
  const added = pasteSourceChoice(s, s.group[0], bundle).commit()
  const [free] = wiresFrom(s.group[0], added)
  assert.equal(free.to, '')
  assert.equal(free.depth, wire.depth)
  assert.ok(added.level > 0)
  assert.equal(bundle.sources.length, 1)
})
