'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, math } = require('./setup.cjs')
const { Session } = require('../../src/editor/model/session.js')
const { incoming, copy } = require('../../src/editor/model/patch.js')
const { sourceChoice } = require('../../src/editor/model/choices.js')
const { media } = require('../../src/editor/model/material.js')
const { grainWindow } = require('../../src/editor/modules/grain.js')
const { grainTime } = require('../../src/editor/modules/sample/time.js')
const { listenSample } = require('../../src/editor/modules/sample/editor.js')
const { edgeView } = require('../../src/editor/modules/sample/edge.js')

test('one grain freezes the scan and respects the reader’s attack without changing the patch', () => {
  for (const preset of ['mica', 'rungs']) {
    const s = new Session(library.get(preset).open().patch)
    const m = s.group[0].sources.find((source) => source.kind === 'take')
    const before = copy(s.p)
    const trial = listenSample(s, m, 'grain')
    const node = trial.patch.parts[0].sources.find((n) => n.id === m.id)
    assert.equal(trial.monitor, m.id)
    assert.equal(node.seek, m.seek)
    assert.equal(node.size, m.size)
    assert.equal(node.skew, m.gate ? m.skew : 50)
    assert.equal(node.gate, 2)
    assert.equal(node.spray, 0)
    for (const link of incoming(trial.patch, m.id)) {
      if (['seek', 'size', 'spray', 'skew'].includes(link.key)) assert.equal(link.on, 0)
    }
    const cut = listenSample(s, m, 'cut').patch.parts[0].sources.find((n) => n.id === m.id)
    assert.equal(cut.clock, 0)
    assert.equal(cut.start, m.start)
    assert.equal(cut.end, m.end)
    assert.equal(listenSample(s, m, 'all').monitor, '')
    assert.deepEqual(s.p, before)
  }
})

test('the timing ruler stays fixed during a drag and follows the launch clock', () => {
  const cloud = grainTime({ size: 240, density: 4, gate: 0 })
  assert.equal(cloud.interval, 60)
  assert.equal(cloud.peak, 0.5)
  const strike = grainTime({ size: 60, gate: 2, skew: 1 }, cloud.span)
  assert.equal(strike.x(strike.size), cloud.x(cloud.interval))
  assert.equal(strike.peak, math.grainPeak(60, 1))
  assert.equal(strike.interval, 0)
  for (const [a, b] of [
    [0.2, 0.8],
    [0.8, 0.2]
  ]) {
    const path = grainWindow(a, b, a, 0.2, 0.5, true)
    assert.equal(path.split('M').length, 3)
    assert.doesNotMatch(path, /NaN|Infinity/)
  }
})

test('trim views keep both ends of a short sample and leave room for long fades', () => {
  const frame = { samples: new Float32Array(11), rate: 48000 }
  assert.deepEqual(edgeView(frame, 1, -1), { first: 0, count: 10, frame })
  const long = { ...frame, samples: new Float32Array(48001) }
  const left = edgeView(long, 0.25, 1, 100)
  const right = edgeView(long, 0.75, -1, 100)
  assert.ok(left.first + left.count > 16800)
  assert.ok(right.first < 31200)
})

test('loading a new source adds the recording and sampler in one undo step', () => {
  const s = new Session(library.get('metro').open().patch)
  s.select(s.pad, 'B')
  const id = media.fromSamples(new Float32Array(200).fill(0.5), 48000, 'Hit')
  const count = s.group[0].sources.length
  const sample = sourceChoice(s, s.group[0], 'take', { settings: { asset: { id } } }).commit()
  assert.equal(s.val(sample, 'asset').id, id)
  assert.equal(s.group[0].sources.length, count + 1)
  s.undo()
  assert.equal(s.group[0].sources.length, count)
})
