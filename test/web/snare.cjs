'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { engine, math } = require('./setup.cjs')
const { effectTaps, limits } = require('../../src/knf/patch/catalog.js')
const { build } = require('../../src/editor/model/create.js')
const { addPart, insert } = require('../../src/editor/model/compose.js')
const { media } = require('../../src/editor/model/material.js')

function setup() {
  const patch = build('Skin')
  const part = addPart(
    patch,
    'osc',
    'Head',
    '',
    { shape: 0, level: 84 },
    { s: 0, d: 72, velocityOut: 0 }
  )
  const bank = insert(patch, part, 'snare', { threshold: -12 })
  function hear(v, band = 'wet') {
    const { render, message, info } = engine(48000)
    message({ type: 'program', patch, restart: true })
    message({ type: 'listen', id: bank.id, band })
    message({ type: 'on', id: 'test', key: 48, v })
    const left = new Float32Array(2180)
    render(left, new Float32Array(left.length))
    const state = info()
    return { left, level: state.levels[bank.id], contacts: state.outlets[bank.id] || [] }
  }
  return { patch, part, bank, hear }
}

test('the same head can miss the wires, catch just a few, or strike them all', () => {
  const { part, bank, hear } = setup()
  const ghost = hear(15)
  assert.ok(ghost.level.input > 0)
  assert.equal(ghost.level.output, 0)
  assert.ok(ghost.left.every((x) => x === 0))
  assert.ok(hear(15, 'input').left.some((x) => x !== 0))

  const touch = hear(45)
  const struck = Array.from(touch.contacts, (x) => x > 0)
  assert.ok(struck.includes(false) && struck.includes(true))
  const at = math.wirePositions(bank)
  for (let i = 0; i < limits.strands; ++i) {
    assert.equal(struck[i], 20 * Math.log10(touch.level.input) > at[2 * i + 1])
    if (i) assert.ok(at[2 * i] > at[2 * i - 2])
  }
  assert.equal(hear(114).contacts.filter((x) => x > 0).length, limits.strands)

  // after the wires the same velocity changes level alone.
  part.amp.velocityOut = 100
  assert.deepEqual(hear(15).contacts, hear(114).contacts)
})

test('hearing one wire keeps its part in the bed even at zero Mix', () => {
  const { patch, bank, hear } = setup()
  bank.mix = 0
  bank.spread = 0
  const restored = media.open(media.pack(patch)).patch.parts[0].fx[0]
  const at = math.wirePositions(restored)
  for (let i = 0; i < limits.strands; i++) assert.equal(at[2 * i], bank.tune)
  const wet = hear(99).left
  const sum = new Float64Array(wet.length)
  for (const band of effectTaps.snare.slice(1)) {
    const { left } = hear(99, band)
    assert.ok(left.some((x) => Math.abs(x) > 0.0001))
    for (let i = 0; i < sum.length; i++) sum[i] += left[i]
  }
  assert.ok(wet.every((x, i) => Math.abs(x - sum[i]) < 1e-6))
})
