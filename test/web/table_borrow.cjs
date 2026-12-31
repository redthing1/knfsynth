'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { play, difference } = require('./support/stereo.cjs')
const { copy, lookup } = require('../../src/editor/model/patch.js')
const { captureDrawing, borrowDrawing } = require('../../src/editor/model/drawings.js')
const { spectrumOf } = require('../../src/editor/model/harmonics.js')
const { Session } = require('../../src/editor/model/session.js')
const { borrowWaves } = require('../../src/editor/model/table_borrow.js')
const { waveAt } = require('../../src/editor/model/wavetable.js')

const sound = (name) => library.get(name).open().patch
const close = (a, b, epsilon = 2e-6) => assert.ok(Math.abs(a - b) < epsilon, a + ' vs ' + b)
const donor = () => lookup(sound('swivel'), 'n7')

test('borrow waves into a moving split without replacing its interpolation or connections', () => {
  const s = new Session(sound('rill'))
  const before = copy(s.p)
  const m = lookup(s.p, 'n3')
  const file = sound('oriel')
  const from = lookup(file, 'n7')
  const wave = captureDrawing(file, from)
  const plan = borrowDrawing(s, m, wave)
  const heard = plan.hear()
  assert.deepEqual(s.p, before)
  plan.commit()
  assert.deepEqual(s.p, heard.patch)
  const expected = copy(before)
  lookup(expected, m.id).cycles.rows = from.cycles.rows
  assert.deepEqual(s.p, expected)
  const source = from.cycles.rows[0].frames[0]
  const preview = lookup(heard.patch, m.id).cycles.rows[0].frames[0]
  const applied = m.cycles.rows[0].frames[0]
  assert.notEqual(preview, source)
  assert.notEqual(applied, preview)
  assert.equal(applied.samples, preview.samples)
  assert.equal(applied.samples, source.samples)
  assert.ok(Object.isFrozen(applied.samples))
  s.undo()
  assert.deepEqual(s.p, before)
})

test('read the source at each receiving knot across rows with different frame counts', () => {
  const { cycles } = lookup(sound('estuary'), 'n7')
  const grid = copy(cycles)
  grid.blend = 'step'
  const [a, b] = grid.rows
  const mix = 0.37
  const at = a.at + mix * (b.at - a.at)
  const samples = waveAt(grid, (a.frames[0].at + a.frames[1].at) / 2, at)
  const right = b.frames.reduce((best, f) =>
    Math.abs(f.at - a.frames[1].at / 2) < Math.abs(best.at - a.frames[1].at / 2) ? f : best
  )
  for (const [i, x] of a.frames[0].samples.entries())
    close(samples[i], x + (right.samples[i] - x) * mix)
})

test('level changes retain the local phase and phase changes retain the local level', () => {
  const to = lookup(sound('rill'), 'n3')
  const from = donor()
  const phase = borrowWaves(from, to, { mode: 'Phase' }).cycles
  const level = borrowWaves(from, to, { mode: 'Level' }).cycles
  for (const [j, row] of to.cycles.rows.entries()) {
    for (const [i, frame] of row.frames.entries()) {
      const a = spectrumOf(frame.samples)
      const b = spectrumOf(waveAt(from.cycles, frame.at, row.at))
      const p = spectrumOf(phase.rows[j].frames[i].samples)
      const q = spectrumOf(level.rows[j].frames[i].samples)
      let shared = 0
      for (let h = 1; h < a.size; h++) {
        close(p.level(h), a.level(h))
        close(q.level(h), b.level(h))
        if (Math.min(a.level(h), b.level(h)) < 0.001) continue
        const aligned = (u, v) => close(Math.cos(((u.phase(h) - v.phase(h)) * Math.PI) / 180), 1)
        aligned(p, b)
        aligned(q, a)
        shared++
      }
      assert.ok(shared > 0, 'check phase on every wave')
    }
  }
})

test('a split keeps the opposite channel through stereo playback, including indexed FM', () => {
  const original = sound('rill')
  const m = lookup(original, 'n3')
  for (const side of ['Group', 'Rest']) {
    const p = copy(original)
    const target = lookup(p, m.id)
    Object.assign(target, borrowWaves(donor(), target, { side }))
    for (const [j, row] of m.cycles.rows.entries())
      for (const [i, frame] of row.frames.entries()) {
        const old = spectrumOf(frame.samples)
        const edited = spectrumOf(target.cycles.rows[j].frames[i].samples)
        const [first, last] = m.cycles.group
        for (let h = 1; h < old.size; h++) {
          if ((h >= first && h <= last) === (side === 'Group')) continue
          close(old.bins[h * 2], edited.bins[h * 2], 2e-7)
          close(old.bins[h * 2 + 1], edited.bins[h * 2 + 1], 2e-7)
        }
      }
    for (const outlet of ['band', 'rest']) {
      const changed = (side === 'Group') === (outlet === 'band')
      const a = play(original, m, outlet)(12000)
      const b = play(p, target, outlet)(12000)
      for (const channel of ['samples', 'right']) {
        const peak = difference(a[channel], b[channel])
        // the projected FM path adapts to the full table's bandwidth.
        assert.ok(changed ? peak > 0.01 : peak < 0.00015, outlet + ' ' + peak)
      }
    }
  }
})

test('a short table still leaves room for an existing upper group', () => {
  const s = new Session(sound('rill'))
  const m = lookup(s.p, 'n3')
  m.cycles.group = [34, 43]
  const p = sound('oilSlick')
  const from = lookup(p, 'n11')
  const next = borrowDrawing(s, m, captureDrawing(p, from)).hear()
  const { cycles } = lookup(next.patch, m.id)
  assert.deepEqual(cycles.group, [34, 43])
  assert.equal(cycles.rows[0].frames[0].samples.length, 128)
})
