'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { math } = require('./setup.cjs')
const { defs, oscillators } = require('../../src/knf/patch/catalog.js')
const { build, create } = require('../../src/editor/model/create.js')
const { addPart, addSource, uid } = require('../../src/editor/model/compose.js')
const { validate } = require('../../src/editor/model/material.js')
const { addWire, oscillatorInputs } = require('../../src/editor/model/oscillators.js')
const { cyclePart } = require('../../src/editor/model/capture.js')
const { captureWave, extractWave } = require('../../src/editor/model/wave_capture.js')

function pair(ratio, values) {
  const patch = build('Pair')
  const part = addPart(patch, 'osc', '', '', { shape: 0, width: 0, ...values })
  const [tone] = part.sources
  const input = addSource(patch, part, 'osc', { shape: 0, width: 0, level: 0, ratio })
  addWire(patch, part, input, tone, { depth: 8 })
  return { patch, tone, inputs: oscillatorInputs(part, tone).inputs }
}

test('keep a fractional PM period at the played pitch across part transposition', () => {
  for (const rate of [44100, 48000, 96000]) {
    const { tone, inputs } = pair(1.5)
    const played = 57
    const take = captureWave({ tone, inputs, rate, played, key: played + 4 })
    assert.equal(take.choice.turns, 2)
    const { first, period, frame } = extractWave(take, take.choice, 0.48)
    assert.ok(Math.abs(frame.transpose + 8) < 1e-6)
    const s = { p: build('Kept'), pad: '' }
    const [table] = cyclePart(s, frame).sources
    validate(s.p)

    // align the new oscillator to the next whole sample of the original.
    const start = Math.ceil(first)
    table.phase = ((start - first) * 100) / period
    const kept = math.captureWave({ tone: table, rate, inputs: [], key: played })
    assert.ok(Math.abs(kept.hz - take.choice.hz) < 1e-6)
    let error = 0,
      energy = 0
    for (let i = 0; i < 2 * period; ++i) {
      const value = take.samples[start + i]
      error += (kept.samples[i] - value) ** 2
      energy += value ** 2
    }
    assert.ok(Math.sqrt(error / energy) < 0.0001)
  }
})

test('the held wave includes processed inputs and survives subsequent plots and edits', () => {
  const { patch, tone, inputs } = pair(5, { pitch: 12 })
  const settings = { tone, inputs, key: 60, rate: 48000 }
  const clean = captureWave(settings)
  const cleanFrame = extractWave(clean, clean.choice, 0.5)
  inputs[0].modFx = [create('drive', uid(patch), '', { drive: 25 })]
  const shaped = captureWave(settings)
  assert.notDeepEqual(shaped.samples, clean.samples)
  assert.equal(shaped.choice.hz, math.hz(60))
  assert.deepEqual(
    shaped.samples.slice(0, math.waveSamples),
    math.waveform({ tone, rate: settings.rate, inputs, key: settings.key }).samples
  )
  assert.deepEqual(extractWave(clean, clean.choice, 0.5), cleanFrame)
})

test('the scope and kept tone stop at the same modulation tap as the wire', () => {
  const { patch, tone, inputs } = pair(3)
  const [hammer, wire] = inputs
  const view = () => math.waveform({ tone, rate: 48000, inputs, key: 57 }).samples.slice()
  const raw = view()
  const drive = create('drive', uid(patch), '', { drive: 24 })
  hammer.modFx = [drive]
  const first = view()
  hammer.modFx.push(create('ladder', uid(patch)))
  const end = view()
  assert.notDeepEqual(first, raw)
  assert.notDeepEqual(end, first)
  for (const [tap, expected] of [
    ['', raw],
    [drive.id, first],
    [undefined, end]
  ]) {
    wire.modTap = tap
    assert.deepEqual(view(), expected)
    const take = captureWave({ tone, inputs, key: 57, rate: 48000 })
    assert.deepEqual(take.samples.slice(0, expected.length), expected)
  }
})

test('wave capture follows the divided clock across different pulse shapes', () => {
  const p = build('Divided wave')
  const [tone] = addPart(p, 'osc', '', '', { width: 0, sub: 62 }).sources
  for (const turns of [3, 4, 8]) {
    tone.subTurns = turns
    tone.subWave = turns === 4 ? 1.36 : 2
    const take = captureWave({ tone, inputs: [], key: 57, rate: 48000 })
    assert.equal(take.choice.turns, turns)
    const { frame } = extractWave(take, take.choice, 0.5)
    assert.ok(Math.abs(frame.transpose + 12 * Math.log2(turns)) < 1e-6)
  }
})

test('capture every oscillator, including a muted driver, into independent editable parts', () => {
  for (const kind of oscillators) {
    const p = build('Original')
    const [tone] = addPart(p, kind, '', '', { level: 0, pan: -20, width: 0 }).sources
    if (kind === 'osc') tone.sub = 25
    const take = captureWave({ tone, inputs: [], key: 48, rate: 48000 })
    if (kind === 'osc') assert.equal(take.choice.turns, 2)
    const draft = { p: build('Layers'), pad: '' }
    for (const edge of [0, 1]) {
      const { frame } = extractWave(take, take.choice, edge)
      for (const output of ['table', 'bank']) {
        const [source] = cyclePart(draft, frame, output).sources
        assert.equal(source.kind, output)
        assert.equal(source.pan, -20)
        assert.ok(source.level >= defs.table.level.initial)
      }
    }
    validate(draft.p)
    assert.equal(p.parts.length, 1)
    assert.equal(tone.level, 0)
  }
})
