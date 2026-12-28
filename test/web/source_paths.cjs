'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play, difference } = require('./support/stereo.cjs')
const { groups } = require('../../src/editor/model/groups.js')
const { chain } = require('../../src/editor/model/chain.js')
const { build } = require('../../src/editor/model/create.js')
const {
  addPart,
  addSource,
  insert,
  remove,
  replace,
  route
} = require('../../src/editor/model/compose.js')
const { copyParts, copySource, paste, pasteSource } = require('../../src/editor/model/transfer.js')
const { validate } = require('../../src/editor/model/material.js')
const { copy } = require('../../src/editor/model/patch.js')

function bass() {
  const p = build('Bend')
  p.echo.on = 0
  p.main.level = -26
  const b = addPart(
    p,
    'osc',
    'Bass',
    '',
    { shape: 0, pitch: -12 },
    { wait: 3.7, a: 5, d: 25, s: 70, r: 19 }
  )
  const low = b.sources[0]
  const upper = addSource(p, b, 'osc', { shape: 2, unison: 4, detune: 12, level: 52 })
  return { p, b, low, upper }
}

const render = (p, node, outlet) => play(p, node, outlet)(3600)
test('one stack goes into the resonant filter, the other stays clean through a delayed amp', () => {
  const { p, b, low, upper } = bass()
  const dry = render(p)
  upper.on = 0
  const bottom = render(p)
  upper.on = 1
  const path = groups.addSources(p, b, [upper], 'Edge')
  const mix = groups.mixer(b)
  const filter = insert(p, path, 'sweep', { cut: 1400, q: 78, band: 70, morph: 41 })
  const before = render(p, mix, 'input')
  const full = render(p)
  const top = render(p, path)
  assert.ok(difference(top.samples, top.right) > 1e-4)
  assert.ok(difference(full.samples, dry.samples) > 1e-4)
  for (const key of ['samples', 'right']) {
    // grouping rounds each partial sum once before the final float addition.
    assert.ok(difference(before[key], dry[key]) < 1e-8)
    const sum = top[key].map((x, i) => x + bottom[key][i])
    assert.ok(difference(sum, full[key]) < 1e-7)
  }
  path.on = 0
  assert.deepEqual(render(p).samples, bottom.samples)
  path.on = 1
  mix.on = 0
  assert.ok(difference(render(p).samples, dry.samples) < 1e-8)
  mix.on = 1
  chain.split(p, filter)
  assert.deepEqual(render(p).right, full.right)
  const second = groups.addSources(p, b, [low], 'Low')
  groups.lanes(b).reverse()
  assert.deepEqual(render(p).samples, full.samples)
  groups.remove(p, second)
  assert.equal(low.output, undefined)
  assert.equal(upper.output, path.id)
  assert.deepEqual(render(p).samples, full.samples)
})

test('a pre-amp filter can sustain after excitation and closes with the note', () => {
  const { p, b, upper } = bass()
  b.sources.shift()
  upper.unison = 1
  const path = groups.addSources(p, b, [upper], 'Ring')
  const filter = insert(p, path, 'sweep', { cut: 530, q: 100 })
  const more = play(p)
  const { post } = more(2500)
  post({ type: 'panel', changes: [{ id: upper.id, key: 'level', scope: '', value: 0 }] })
  const held = more(14000).samples
  assert.ok(held.subarray(11000).some((x) => Math.abs(x) > 0.001))
  post({ type: 'off', id: 'hit' })
  const tail = more(9000).samples
  assert.ok(tail.subarray(1300).every((x) => x === 0))
  chain.move(p, filter, b.fx)
  const outside = play(p)
  outside(2500).post({ type: 'off', id: 'hit' })
  const after = outside(9000).samples
  assert.ok(after.subarray(1300, 2300).some((x) => Math.abs(x) > 0.001))
  assert.ok(after.subarray(5000).every((x) => x === 0))
})

test('a source route belongs to its slot through swaps, copy, borrowing and deletion', () => {
  const { p, b, low, upper } = bass()
  const path = groups.addSources(p, b, [upper], 'Edge')
  const filter = insert(p, path, 'ladder', { cut: 912 })
  route(p, 'velocity', filter, 'cut', 15)
  replace(p, upper, 'table')
  assert.equal(upper.output, path.id)
  groups.assign(b, [upper], null)
  replace(p, upper, 'osc')
  assert.equal(upper.output, undefined)
  groups.assign(b, [upper], path)
  const clone = paste(p, copyParts(p, [b]))
  assert.notEqual(clone.sources[1].output, path.id)
  assert.deepEqual(groups.members(clone, groups.lanes(clone)[0]), [clone.sources[1]])
  const other = copySource(p, b, upper)
  const simple = pasteSource(p, other, b)
  assert.equal(simple.node.output, undefined)
  const wrong = copy(p)
  wrong.parts[1].sources[0].output = path.id
  assert.throws(() => validate(wrong))
  assert.throws(() => groups.assign(clone, [low], path))
  assert.equal(remove(p, path), true)
  assert.equal(groups.mixer(b), null)
  assert.equal(upper.output, undefined)
  assert.equal(
    p.links.some((l) => l.to === filter.id),
    false
  )
  validate(p)
})

test('routings on a held oscillator fade while fresh notes start on the selected path', () => {
  const { p, b, low } = bass()
  b.sources.pop()
  const path = groups.addSources(p, b, [], 'Silent')
  path.level = 0
  const next = groups.addSources(p, b, [], 'Other')
  const run = play(p)
  const dry = play(copy(p))
  const { post } = run(4903)
  dry(4903)
  const commit = () => post({ type: 'program', patch: p })
  const check = (n, weight) => {
    const y = run(n)
    const x = dry(n)
    const target = x.samples.map((v, i) => v * weight(i))
    assert.ok(difference(y.samples, target) < 1e-7)
  }
  groups.assign(b, [low], path)
  commit()
  check(37, (i) => 1 - i / 192)
  groups.lanes(b).reverse()
  commit()
  check(29, (i) => 1 - (37 + i) / 192)
  groups.assign(b, [low], next)
  commit()
  check(220, (i) => 1 - (66 / 192) * Math.max(0, 1 - i / 192))
  groups.assign(b, [low], path)
  commit()
  post({ type: 'on', key: 71, v: 93, id: 'fresh' })
  check(530, (i) => Math.max(0, 1 - i / 192))
})

test('one pitch gesture transposes the stack, its filter and the clean oscillator together', () => {
  const { p, b, upper } = bass()
  const path = groups.addSources(p, b, [upper], 'Top')
  insert(p, path, 'sweep', { cut: 693, key: 100, q: 55 })
  insert(p, b, 'filter', { cut: 2400, key: 78, q: 46 })
  const raised = copy(p)
  raised.parts[0].amp.pitch = 12
  const { engine } = require('./setup.cjs')
  function playAt(patch, key) {
    const player = engine(48000)
    player.message({ type: 'program', patch: validate(patch), restart: true })
    player.message({ type: 'on', key, v: 90, id: 'a' })
    const left = new Float32Array(8551)
    player.render(left, new Float32Array(left.length))
    return [left, player.info().timing[b.id].pitch]
  }
  const [reference, referencePitch] = playAt(p, 55)
  const [octave, pitch] = playAt(raised, 43)
  assert.deepEqual(octave, reference)
  assert.equal(referencePitch, pitch)
  const bend = route(p, 'velocity', b.amp, 'pitch', 12)
  const [moved, bent] = playAt(p, 43)
  assert.ok(bent > 43 && bent < 55)
  assert.ok(difference(moved, reference) > 0.001)
  bend.amount = 0
  assert.equal(playAt(p, 43)[1], 43)
})
