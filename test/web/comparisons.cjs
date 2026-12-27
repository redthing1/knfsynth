'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const M = require('./setup.cjs')

test('Turn B has two resolutions, keeps the same three inputs and saves both sets of drawings', () => {
  const p = M.library.get('turn').open().other,
    m = p.parts[0].sources[0]
  const wide = M.media.open(
    JSON.parse(JSON.stringify(require('../../library/voice/turn.knf.json')))
  ).other
  M.replace(wide, wide.parts[0].sources[0], 'bank')
  const narrow = M.copy(m.frames),
    pos = m.morph
  const controls = (k) =>
    M.incoming(p, m.id, k).map(({ from, via, amount, curve, scale, viaAmount, on }) => ({
      from,
      via,
      amount,
      curve,
      scale,
      viaAmount,
      on
    }))
  const assignments = controls('morph')
  assert.equal(assignments.length, 3)
  M.replace(p, m, 'bank')
  M.validate(p)
  assert.equal(m.seek, pos)
  assert.deepEqual(controls('seek'), assignments)
  assert.equal(m.partials.points.length, 5)
  assert.equal(m.partials.group.length, 128)
  assert.equal(
    m.partials.group.reduce((a, b) => a + b),
    104
  )
  for (const key of [36, 48, 63]) {
    const settings = { keys: [key], frames: 18000 }
    const actual = M.renderNote(p, settings)
    assert(actual.some((v) => Math.abs(v) > 0.01))
    assert.deepEqual(actual, M.renderNote(wide, settings))
  }
  m.level = 36
  m.partials.points[3].levels[10] = 0.42
  M.replace(p, m, 'wave')
  assert.equal(m.level, 36)
  assert.deepEqual(controls('morph'), assignments)
  assert.deepEqual(m.frames, narrow)
  const saved = M.media.open(M.media.pack(p)).patch,
    other = saved.parts[0].sources[0]
  M.replace(saved, other, 'bank')
  M.validate(saved)
  assert.equal(other.partials.points[3].levels[10], 0.42)
  assert.notEqual(wide.parts[0].sources[0].partials.points[3].levels[10], 0.42)
})

test('Factory comparisons are independently recoverable after copying a side', () => {
  for (const entry of M.library.values()) {
    const { patch: a, other: b } = entry.open()
    if (!b) continue
    const s = new M.Session(a, () => {}, b)
    assert.notDeepEqual(a, b)
    assert.deepEqual(M.validate(s.p), a)
    s.compare(1)
    assert.deepEqual(M.validate(s.p), b)
    s.duplicate()
    assert.deepEqual(s.p, b)
    s.reset()
    assert.deepEqual(s.p, a)
    s.compare(1)
    assert.deepEqual(s.p, b)
  }
})

test('Filter graph follows the actual DSP, including phase cancellations in a parallel mix', () => {
  const sr = 48000
  const { filter } = require('./support/response.cjs')
  for (const type of [0, 1, 2, 3, 4, 5])
    for (const f of [250, 1000, 4500]) {
      const m = M.create('filter', 'n1', 'Test', { cut: 1520, mix: 67, q: 35, type, key: 60 })
      const n = 4800
      const input = new Float32Array(n)
      let a = 0,
        b = 0
      for (let i = 0; i < n; i++) input[i] = Math.cos((2 * Math.PI * i * f) / sr)
      const x = filter(m, 53, sr, input)
      for (let i = n / 2; i < n; i++) {
        const angle = (2 * Math.PI * i * f) / sr
        a += (4 * x[i] * Math.cos(angle)) / n
        b -= (4 * x[i] * Math.sin(angle)) / n
      }
      const [u, v] = M.math.transfer(m, f, 53, sr)
      assert.ok(Math.hypot(a - u, b - v) < 1e-5, 'type ' + type + ' @ ' + f + ' Hz')
    }
})

test('Missing overlap is really silent. Moving the same insert to Shared keeps each isolated tone', () => {
  const P = require('./support/overlap.cjs')
  for (const interval of [3, 6, 7]) {
    const a = P.compare(M.library.get('pair').open().patch, interval),
      b = P.compare(M.library.get('pair').open().other, interval)
    for (const note of ['low', 'high'])
      assert.ok(P.rms(a[note].map((v, i) => v - b[note][i])) < 1e-7)
    assert.ok(a.relative < -130 && b.relative > -10)
    assert.ok(a.beat < -90 && b.beat > -50)
    assert.ok(P.rms(b.residue) > 0.025)
    if (interval === 6) {
      assert.ok(Math.abs(b.diff - 91.127) < 0.01)
      const bins = P.spectrum(b.both)
      assert.ok(Math.abs(bins[Math.round((b.diff * P.size) / P.rate)] - b.beat) < 1.6)
    }
  }
})

test('Output protection is transparent below the knee, symmetric and bounded', () => {
  for (let i = 0; i <= 1200; i++) {
    const x = i / 100
    const y = M.math.protect(x)
    if (x <= 0.72) assert.equal(y, x)
    if (x) assert.equal(M.math.protect(-x), -y)
    assert.ok(y <= 0.9200001 && y >= M.math.protect(x - 0.01))
  }
})

test('Five and ten spectral frames can be edited independently. A new interpolated frame is neutral', () => {
  const { patch: a, other: b } = M.library.get('rain').open()
  const m = a.parts[0].sources[0]
  const detail = b.parts[0].sources[0]
  // render one complete pass without the speed macro shortening it.
  for (const p of [a, b]) p.links.find((link) => link.key === 'time').amount = 0
  const rate = 48000
  const frames = Math.round((m.time * rate) / 1000)
  const render = (p) => M.renderNote(p, { keys: [57], rate, frames, velocity: 120 })
  const power = (data) => data.reduce((s, v) => s + v * v, 0)
  const error = (a, b) => Math.sqrt(power(b.map((v, i) => v - a[i])) / power(a))
  const x = render(a),
    y = render(b)
  assert.equal(m.points.length, 5)
  assert.equal(detail.points.length, 10)
  for (const point of m.points) {
    assert.deepEqual(
      detail.points.find((f) => f.at === point.at),
      point
    )
  }
  assert.ok(error(y, x) > 0.1)
  const start = m.points[1].at
  const end = m.points[2].at
  const at = (start + end) * 0.5
  m.points.splice(2, 0, { at, bands: M.fieldBands(m.points, at) })
  assert.deepEqual(render(a), x)
  m.seed++
  assert.ok(error(x, render(a)) > 1.2)
  m.seed--
  m.points[2].bands.fill(0)
  const z = render(a)
  assert.ok(error(x, z) > 0.1)
  // allow a control ramp at either end of the edited interval.
  const before = Math.floor(start * frames) - 64
  const after = Math.ceil(end * frames) + 64
  assert.deepEqual(z.slice(0, before), x.slice(0, before))
  assert.deepEqual(z.slice(after), x.slice(after))
  assert.deepEqual(render(b), y)
})

function scan(kind, clock, time = 800, seek = 20) {
  const p = M.build('Travel')
  const m = M.addPart(p, kind, 'Tone', '', { time, seek, clock }, { s: 100 }).sources[0]
  const player = M.engine(48000)
  player.message({ type: 'program', patch: p, restart: true })
  player.message({ type: 'on', id: 'held', key: 62, v: 100 })
  return {
    move(key, value) {
      player.message({ type: 'panel', changes: [{ id: m.id, key, value }] })
    },
    advance(frames) {
      player.render(new Float32Array(frames), new Float32Array(frames))
      return player.info().cursor[m.id]
    }
  }
}

test('Partials and Noise field report the same scan modes at the sounding voice', () => {
  for (const kind of ['bank', 'field']) {
    for (const [clock, at, want] of [
      [0, 1200, 1],
      [0, 200, 0.45],
      [1, 1200, 0.7],
      [2, 1200, 0.3],
      [3, 1200, 0.2]
    ]) {
      const source = scan(kind, clock)
      const cursor = source.advance(at * 48)
      assert.ok(Math.abs(cursor - want) < 1e-8, kind + ' ' + clock + ' ' + cursor)
    }
  }
})

test('Travel changes speed while Position can still seek on a held note', () => {
  for (const kind of ['bank', 'field']) {
    const source = scan(kind, 1, 375, 0)
    const here = source.advance(1477 * 128)
    source.move('time', 381)
    assert.ok(Math.abs(source.advance(1) - here - 1 / (381 * 48)) < 1e-9)
    const mid = source.advance(113)
    source.move('time', 750)
    assert.ok(Math.abs(source.advance(480) - mid - 10 / 750) < 1e-9)
    source.move('seek', 20)
    assert.ok(Math.abs(source.advance(480) - mid - 20 / 750 - 0.2) < 1e-9)
  }
})

test('Noise field frames have increasing positions and complete nonnegative bands', () => {
  for (const corrupt of [
    (o) => o.points[0].bands.pop(),
    (o) => (o.points[1].at = o.points[0].at),
    (o) => (o.points[1].bands[1] = -1)
  ]) {
    const b = M.library.get('rain').open().patch
    corrupt(b.parts[0].sources[0])
    assert.throws(() => M.validate(b), /noise field/)
  }
})

test('Linden changes which echo ducks without changing the dry strings', () => {
  const { patch: send, other: ret } = M.library.get('linden').open()
  assert.deepEqual(send.parts, ret.parts)
  assert.deepEqual(send.mods, ret.mods)
  assert.deepEqual(send.seq, ret.seq)
  const hit = { keys: [61, 68, 75], velocity: 90, gate: 6250, frames: 48000 }
  const first = M.renderNote(send, hit)
  const second = M.renderNote(ret, hit)
  const arrival = Math.floor(send.echo.time * 48)
  assert.deepEqual(first.subarray(0, arrival), second.subarray(0, arrival))
  send.echo.on = ret.echo.on = 0
  const dry = M.renderNote(send, hit)
  assert.deepEqual(dry, M.renderNote(ret, hit))

  // after a single short chord there is nothing left to duck the return.
  // ducking the send has already softened what reached the delay.
  const power = (audio) =>
    audio
      .subarray(arrival, arrival + 1200)
      .reduce((sum, x, i) => sum + (x - dry[arrival + i]) ** 2, 0)
  assert.ok(power(second) > 3 * power(first))
  assert.ok(power(first) > 0)
})
