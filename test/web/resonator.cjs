'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { math, engine } = require('./setup.cjs')
const { build, create } = require('../../src/editor/model/create.js')
const { addPart, insert } = require('../../src/editor/model/compose.js')
const { copy, lookup } = require('../../src/editor/model/patch.js')
const { Parameter } = require('../../src/editor/fabric/parameter.js')
const { modeUnits } = require('../../src/editor/model/resonator.js')
const { difference } = require('./support/stereo.cjs')

test('each ring follows the key, stretch and damping with independent tuning and decay', () => {
  const m = create('body', 'n1', 'Bowl', { tune: 220, decay: 360, damp: 0, stretch: 12 })
  const base = math.resonances(m)
  m.modes.cents[2] = 700
  m.modes.lengths[2] = 3
  const changed = math.resonances(m)
  const higher = math.resonances(m, 72)
  for (const [i, row] of changed.entries()) {
    assert.equal(higher[i].frequency, row.frequency * 2)
    assert.equal(higher[i].decay, row.decay)
    if (i !== 2) assert.deepEqual(row, base[i])
  }
  assert.ok(Math.abs(changed[2].frequency / base[2].frequency - 2 ** (7 / 12)) < 1e-8)
  assert.equal(changed[2].decay, 1080)
  m.damp = 60
  const damped = math.resonances(m)
  assert.equal(damped[0].decay, 360)
  assert.ok(damped[2].decay < changed[2].decay)
})

test('absolute entry keeps the pitch and decay heard when the editor opened', () => {
  const m = create('body', 'n1', 'Plate', { tune: 220, decay: 500, damp: 0 })
  m.modes.cents[1] = 700
  m.modes.lengths[1] = 0.5
  let note = 72
  const units = (axis) => modeUnits(axis, m.modes, 1, math.resonances(m, note)[1])
  const pitch = new Parameter({
    name: 'Tune',
    min: -1200,
    max: 1200,
    unit: 'ct',
    alternate: () => units('Tune')
  })
  const ring = new Parameter({ name: 'Ring', max: 400, unit: '%', alternate: () => units('Ring') })
  const atEntry = pitch.alternate()
  const duration = ring.alternate()
  note = 60
  m.decay = 350
  assert.ok(Math.abs(pitch.parse('440 Hz', atEntry) + 1200) < 1e-9)
  assert.ok(Math.abs(pitch.parse('440 Hz')) < 1e-9)
  assert.equal(pitch.parse('50 ct'), 50)
  assert.equal(ring.parse('125 ms', duration), 25)
  assert.equal(ring.parse('350ms'), 100)
  assert.equal(ring.parse('52.5 %'), 52.5)
  assert.equal(pitch.secondary(0, atEntry), '880 Hz')
  assert.equal(ring.secondary(100), '350 ms')
})

function hammer(p, node, index) {
  const dsp = engine(48000)
  const listen = (id) => dsp.message({ type: 'listen', id, band: 'mode', index })
  dsp.message({ type: 'program', patch: p, restart: true })
  if (index != null) listen(node.id)
  dsp.message({ type: 'on', id: 'hit', key: 66, v: 110 })
  const run = () => {
    const left = new Float32Array(4096)
    const right = new Float32Array(left.length)
    dsp.render(left, right)
    return [left, right]
  }
  const probe = run()
  if (index != null) listen('')
  run()
  return { probe, resumed: run() }
}

for (const shared of [false, true]) {
  test(
    'one mode can be heard without disturbing the ' + (shared ? 'shared' : 'part') + ' chain',
    () => {
      const p = build('Spoon')
      const part = addPart(p, 'noise', 'Tap', '', { level: 23 }, { a: 1, s: 55 })
      const branch = insert(p, shared ? null : part, 'parallel').lanes[0]
      const body = insert(p, branch, 'body', { mode: 1, mix: 100 })
      insert(p, branch, 'filter', { cut: 1850 })
      insert(p, null, 'room')
      const solo = copy(p)
      lookup(solo, body.id).modes.levels.fill(0)
      lookup(solo, body.id).modes.levels[2] = body.modes.levels[2]

      const all = hammer(p, body)
      const heard = hammer(p, body, 2)
      const expected = hammer(solo, body, 2)
      const silent = hammer(solo, body, 1)
      for (const [ch, samples] of heard.probe.entries()) {
        assert.ok(samples.some((x) => Math.abs(x) > 0.001))
        assert.ok(difference(samples, all.probe[ch]) > 0.001)
        assert.deepEqual(samples, expected.probe[ch])
        assert.ok(silent.probe[ch].every((x) => x === 0))
        assert.deepEqual(all.resumed[ch], heard.resumed[ch])
      }
    }
  )
}
