'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
require('./setup.cjs')
const { brush, spectrumOf } = require('../../src/editor/model/harmonics.js')
const { bandTools } = require('../../src/editor/model/harmonic_shape.js')

const tool = (name) => bandTools.find((t) => t.name === name)
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, a + ' vs ' + b)
const ratio = (wave) => wave.level(6) / wave.level(3)

function frame(scale = 1, n = 256) {
  const samples = Array.from({ length: n }, (_, i) => {
    const sin = (h) => Math.sin((2 * Math.PI * i * h) / n + h * 0.31)
    return scale * (0.31 * sin(1) + 0.4 * sin(3) + 0.1 * sin(6) + 0.2 * sin(9))
  })
  return { samples }
}

function change(name, amount) {
  const row = [frame()]
  const edit = brush(row, 0)
  edit.move(tool(name), 3, 7, amount)
  edit.apply(row)
  return spectrumOf(row[0].samples)
}

test('each brush keeps the energy of the band and the phase of its partials', () => {
  const start = spectrumOf(frame().samples)
  for (const { name, max } of bandTools) {
    const wave = change(name, max)
    close(wave.energy, start.energy)
    for (const h of [1, 2, 8, 9]) close(wave.level(h), start.level(h))
    for (const h of [1, 3, 6, 9]) close(wave.phase(h), start.phase(h), 0.02)
  }
})

test('contrast reveals detail without filling gaps and blur crosses them', () => {
  const lift = change('Contrast', -100)
  close(ratio(lift), 0.5)
  close(ratio(change('Contrast', 100)), 1 / 16)
  close(lift.level(4), 0)
  assert.ok(change('Blur', 100).level(4) > 0.1)
  assert.ok(ratio(change('Thin', 100)) > 0.25)
})

test('an octave of tilt tapers in dB across frames, then returns exactly to the start', () => {
  const row = [frame(), frame(0.4), frame(0), frame()]
  const start = row.map((f) => f.samples)
  const edit = brush(row, 1, 1)
  for (const amount of [-11, 6]) {
    edit.move(tool('Tilt'), 3, 7, amount)
    edit.apply(row)
  }
  for (const [i, slope] of [3, 6].entries()) {
    const wave = spectrumOf(row[i].samples)
    close(20 * Math.log10(ratio(wave) / 0.25), slope, 0.0001)
    close(wave.energy, spectrumOf(start[i]).energy)
  }
  assert.equal(row[2].samples, start[2])
  assert.equal(row[3].samples, start[3])
  edit.move(tool('Tilt'), 3, 7, 0)
  edit.apply(row)
  row.forEach((f, i) => assert.equal(f.samples, start[i]))
})

test('a wide stroke thins the same harmonics in every frame, only on release', () => {
  const row = Array.from({ length: 10 }, (_, i) => frame((i + 1) / 10, 2048))
  const edit = brush(row, 2, Infinity)
  const previous = row[4].samples
  edit.move(tool('Thin'), 3, 7, 60)
  edit.apply(row, true)
  assert.equal(row[4].samples, previous)
  const expected = ratio(spectrumOf(row[2].samples))
  assert.ok(Math.abs(expected - 0.25) > 0.1)
  edit.apply(row)
  for (const f of row) close(ratio(spectrumOf(f.samples)), expected, 0.001)
})
