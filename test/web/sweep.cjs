'use strict'
const test = require('node:test')
const a = require('node:assert/strict')
const { filterEngines, ladderKinds } = require('../../src/knf/patch/catalog.js')
const { library, math } = require('./setup.cjs')
const { replace, insert, route: addRoute } = require('../../src/editor/model/compose.js')
const { create } = require('../../src/editor/model/create.js')
const { validate } = require('../../src/editor/model/material.js')
const { copy, incoming, lookup, read } = require('../../src/editor/model/patch.js')
const { play } = require('./support/stereo.cjs')
const { evaluate, measure, sweepPair } = require('./support/response.cjs')
test('Small-signal plots agree with measured amplitude and phase at all taps', () => {
  for (const kind of ladderKinds)
    for (const rate of [32000, 44100, 48000, 96000])
      for (const poles of [0, 1, 2]) {
        const m = create(kind, 'n1', 'Test', {
          poles,
          mix: 72,
          cut: 1400,
          q: 62,
          push: 7,
          trim: 3.5
        })
        for (const f of [148, 1100, 5800]) {
          const v = measure(m, f, 0.00001, rate)
          a.ok(v.error < 0.00001, kind + ' ' + poles + ' ' + f + ' ' + v.error)
        }
        const strong = measure(m, 1100, 1, rate)
        a.ok(strong.error > 0.05)
      }
})
test('a narrower boost keeps the bass while releasing the peak', () => {
  for (const kind of ladderKinds) {
    const m = create(kind, 'n1', 'Lift', { cut: 1200, q: 82, bass: 100, push: 24 })
    const level = (hz) => Math.hypot(...math.transfer(m, hz, 60, 48000))
    const bass = level(0)
    let peak = level(m.cut)
    for (const range of [25, 65, 100]) {
      m.bassFocus = range
      a.ok(Math.abs(level(0) - bass) < 1e-7)
      a.ok(level(m.cut) < peak)
      peak = level(m.cut)
      a.ok(measure(m, 75, 1e-6, 48000).error < 1e-5)
    }
    m.bass = 0
    a.ok(Math.abs(level(m.cut) - peak) < 1e-6)
  }
})

test('The band stays level and the dip follows the same pitch in both directions', () => {
  for (const kind of ladderKinds) {
    const m = create(kind, 'n1', 'Tap', { cut: 1600, q: 0, poles: -1, key: 100 })
    const at = measure(m, 1600)
    a.ok(Math.abs(at.db) < 0.01)
    a.ok(at.error < 1e-5)
    a.ok(Math.hypot(...math.transfer(m, 0, 60, 48000)) < 1e-9)

    m.q = 68
    for (const rate of [32000, 48000, 96000]) {
      for (const key of [48, 60, 72]) {
        for (const poles of [2.4, 2.7, 3]) {
          m.poles = poles
          const { cutoff, dip } = math.filterPitches(m, key, rate)
          const restored = math.ladderTapAt(m, dip, key, rate)
          a.ok(Math.abs(restored - poles) < 1e-10)
          a.ok(dip >= cutoff - 0.001)
          a.ok(Math.hypot(...math.transfer(m, dip, key, rate)) < 1e-5)
          if (key === 60 && poles === 2.7) a.ok(measure(m, dip, 1e-5, rate).db < -95)
        }
      }
    }
    if (kind === 'transistor') {
      m.feedback = 62
      m.poles = 2.6
      m.cut = 8900
      const { dip } = math.filterPitches(m)
      a.ok(Math.abs(math.ladderTapAt(m, dip) - m.poles) < 1e-10)
      a.ok(measure(m, dip).db < -70)
    }
  }
})

test('Return moves the ringing pitch with tracking and can silence the upper mode', () => {
  const m = create('transistor', 'n1', 'Keys', { cut: 440, q: 60, key: 100, feedback: 96 })
  a.deepEqual(math.filterPitches(m, 72), { cutoff: 880, second: 220, ring: 220 })
  m.feedback = -96
  a.deepEqual(math.filterPitches(m, 72), { cutoff: 880, second: 0, ring: 880 })
  m.q = 100
  m.feedback = 25
  a.equal(math.filterPitches(m).ring, 0)
  m.feedback = 0
  a.equal(math.filterPitches(m).ring, 440)

  for (const feedback of [-42, 68]) {
    m.q = 60
    m.feedback = feedback
    for (const f of [110, 440]) a.ok(measure(m, f, 0.00001, 48000).error < 0.00001)
  }
})

test('Sweeps are matched in aggregate without hiding level variation at new keys', () => {
  for (const kind of filterEngines) {
    if (kind === 'filter') continue
    const { tuned, fresh } = evaluate({ kind })
    a.ok(Math.abs(tuned.diff) < 0.005)
    a.ok(Math.abs(fresh.diff) < 0.2)
    a.ok(fresh.levels.some((x) => x.diff < -0.5))
    a.ok(tuned.levels.every((x) => x.relativeDelta > -20))
  }
})

test('The filter reports input and internal attenuation independently', () => {
  const p = sweepPair().patch
  const m = p.parts[0].fx[0]
  const readPeak = (cells) => {
    m.cells = cells
    const { loss, cells: depth } = play(p)(4800).info()
    a.ok(loss[m.id] > 0)
    return depth[m.id]
  }
  for (const kind of ['transistor', 'diode', 'cascade']) {
    replace(p, m, kind)
    const quiet = readPeak(0)
    const driven = readPeak(100)
    a.ok(quiet > 0 && quiet < driven / 4 && driven < 16)
  }
})
test('Transistor shows the measured cell range and mirrors its current with Bias', () => {
  const span = 4
  for (const cells of [0, 58, 100]) {
    const m = { cells, bias: 0 }
    const neutral = math.transistorCurve(m, span).slice()
    const high = math.transistorCurve({ ...m, bias: 100 }, span).slice()
    const low = math.transistorCurve({ ...m, bias: -100 }, span)
    const mid = (neutral.length - 1) / 2
    a.equal(high[mid], 0)
    a.equal(math.transistorPeak(m, 0), 0)
    for (let i = 1; i <= mid; i++) {
      a.ok(high[mid + i] < neutral[mid + i])
      a.ok(neutral[mid + i] < low[mid + i])
      a.equal(low[mid - i], -high[mid + i])
      a.ok(high[mid + i] > high[mid + i - 1])

      const voltage = (i / mid) * span
      const loss = 20 * Math.log10(voltage / neutral[mid + i])
      a.ok(Math.abs(math.transistorPeak(m, loss) - voltage) < 0.0001)
    }
  }
})

test('Edge plots include the resampler phase, and the Clip tap moves attenuation out of the loop', () => {
  for (const type of [0, 1]) {
    const m = create('edge', 'n1', 'Test', { type, cut: 5300, q: 66, clip: 64, mix: 58, push: 16 })
    for (const hz of [200, 5300, 13500, 20480]) {
      const result = measure(m, hz)
      a.ok(result.error < 1e-5, type + ' / ' + hz + ' / ' + result.error)
    }
  }
  const p = sweepPair().patch
  const m = p.parts[0].fx[0]
  replace(p, m, 'edge')
  m.push = 21
  const loss = (clip) => {
    m.clip = clip
    const meters = play(p)(4800).info()
    return [meters.loss[m.id] || 0, meters.cells[m.id] || 0]
  }
  const [raw, feedback] = loss(0)
  const [limited, rest] = loss(100)
  a.equal(raw, 0)
  a.equal(rest, 0)
  a.ok(limited > 1)
  a.ok(Math.abs(limited - feedback) < 0.001)
})

test('Swapping filter engines preserves shared cutoff gestures and parks exclusive changes', () => {
  const { patch: p, other } = sweepPair()
  const m = p.parts[0].fx[0],
    id = m.id
  const before = copy(incoming(p, id, 'cut'))
  m.trim = -3
  m.key = 92
  m.mix = 54
  m.type = 4
  replace(p, m, 'ladder')
  a.equal(m.key, 92)
  a.equal(m.mix, 54)
  a.equal(m.trim, other.parts[0].fx[0].trim)
  a.equal(incoming(p, id, 'push')[0].from, 'pressure')
  a.deepEqual(incoming(p, id, 'cut'), before)
  m.cut = 500
  m.q = 87
  m.push = 25
  m.poles = 1
  replace(p, m, 'filter')
  a.equal(m.cut, 500)
  a.equal(m.q, 87)
  a.equal(m.type, 4)
  a.equal(m.trim, -3)
  a.deepEqual(incoming(p, id, 'cut'), before)
  a.equal(incoming(p, id, 'push').length, 0)
  const q = validate(copy(p)),
    f = lookup(q, id)
  replace(q, f, 'ladder')
  a.equal(f.push, 25)
  a.equal(f.poles, 1)
  a.equal(f.q, 87)
  a.deepEqual(incoming(q, id, 'cut'), before)
  validate(q)
})
test('Two controls named Type or Trim do not accidentally share a stroke or route', () => {
  const p = library.get('emptyKit').open().patch,
    b = p.parts[0],
    m = insert(p, b, 'filter'),
    id = m.id
  const scope = b.pad + 'B'
  const route = addRoute(p, 'velocity', m, 'trim', 3)
  p.local[scope] = {
    [id + '.type']: 5,
    [id + '.trim']: -3,
    [id + '.cut']: 1215,
    [route.id + '.amount']: -6
  }
  replace(p, m, 'ladder')
  a.equal(read(p, m, 'trim', scope), 0)
  a.equal(read(p, m, 'cut', scope), 1215)
  replace(p, m, 'drive')
  a.equal(read(p, m, 'type', scope), 0)
  a.equal(read(p, m, 'trim', scope), -3)
  a.equal(lookup(p, route.id), undefined)
  validate(p)
  replace(p, m, 'ladder')
  replace(p, m, 'filter')
  a.equal(read(p, m, 'cut', scope), 1215)
  a.equal(read(p, m, 'type', scope), 5)
  a.equal(read(p, lookup(p, route.id), 'amount', scope), -6)
  validate(p)
})

test('Moving the centre through a notch and band-pass agrees with measured audio', () => {
  for (const [morph, band] of [
    [0, 100],
    [50, 0],
    [50, 100],
    [67, 41],
    [100, 0]
  ]) {
    const m = create('sweep', 'n1', 'Sweep', {
      cut: 1312,
      q: 68,
      push: 16,
      morph,
      band,
      mix: 62,
      trim: -5
    })
    for (const f of [248, 1312, 13072]) {
      const v = measure(m, f)
      a.ok(v.error < 0.00002, [morph, band, f, v.error].join(' '))
    }
  }
})

test('A three-way filter exchange retains shared motion and independent staging', () => {
  const p = sweepPair().patch
  const m = p.parts[0].fx[0]
  const cut = copy(incoming(p, m.id, 'cut'))
  replace(p, m, 'sweep')
  m.push = 31
  m.morph = 36
  m.band = 59
  m.trim = -7
  const morph = addRoute(p, 'velocity', m, 'morph', 28)
  addRoute(p, 'key', m, 'push', -6)
  replace(p, m, 'ladder')
  a.equal(m.push, 13)
  a.deepEqual(
    incoming(p, m.id, 'push').map((r) => r.from),
    ['pressure']
  )
  m.cut = 704
  m.q = 71
  replace(p, m, 'filter')
  const q = validate(copy(p))
  const fx = q.parts[0].fx[0]
  replace(q, fx, 'sweep')
  a.deepEqual([fx.cut, fx.q, fx.morph, fx.band, fx.push, fx.trim], [704, 71, 36, 59, 31, -7])
  a.deepEqual(incoming(q, fx.id, 'cut'), cut)
  a.deepEqual(
    incoming(q, fx.id, 'push').map((r) => r.from),
    ['key']
  )
  a.equal(incoming(q, fx.id, 'morph')[0].id, morph.id)
  validate(q)
})

test('Shared pressure and stroke controls follow each ladder after a detour', () => {
  const p = library.get('emptyKit').open().patch
  const part = p.parts[0]
  const m = insert(p, part, 'ladder')
  const scope = part.pad + 'A'
  const pressure = addRoute(p, 'pressure', m, 'push', 12)
  const sweep = addRoute(p, 'wheel', m, 'poles', 1.25)
  const shape = addRoute(p, 'velocity', m, 'bassFocus', 63)
  m.bassFocus = 37
  p.local[scope] = {
    [m.id + '.push']: 24,
    [pressure.id + '.amount']: 7,
    [m.id + '.poles']: -0.4,
    [m.id + '.bassFocus']: 76
  }
  m.trim = -2
  replace(p, m, 'transistor')
  a.equal(m.trim, 0)
  m.trim = 3
  m.poles = 1
  m.cells = 72
  m.feedback = 46
  replace(p, m, 'diode')
  a.equal(m.trim, 0)
  a.equal(m.cells, 72)
  m.trim = 5
  m.cells = 58
  m.push = 21
  m.cut = 731
  replace(p, m, 'filter')
  replace(p, m, 'drive')
  a.equal(lookup(p, pressure.id), undefined)
  m.variants = Object.fromEntries(Object.entries(m.variants).reverse())
  const saved = validate(copy(p))
  const fx = lookup(saved, m.id)
  const trims = { ladder: -2, transistor: 3, diode: 5 }
  for (const model of ['ladder', 'transistor', 'diode', 'ladder']) {
    replace(saved, fx, model)
    a.equal(fx.trim, trims[model])
    if (model !== 'ladder') a.equal(fx.cells, 58)
    if (model === 'transistor') a.equal(fx.feedback, 46)
    a.deepEqual([fx.poles, fx.push, fx.cut], [1, 21, 731])
    a.deepEqual(incoming(saved, fx.id, 'push'), [pressure])
    a.deepEqual(incoming(saved, fx.id, 'poles'), [sweep])
    a.equal(fx.bassFocus, 37)
    a.deepEqual(incoming(saved, fx.id, 'bassFocus'), [shape])
    a.equal(read(saved, fx, 'poles', scope), -0.4)
    a.equal(read(saved, fx, 'bassFocus', scope), 76)
    a.equal(read(saved, fx, 'push', scope), 24)
    a.equal(read(saved, lookup(saved, pressure.id), 'amount', scope), 7)
    replace(saved, fx, 'sweep')
    a.equal(incoming(saved, fx.id, 'push').length, 0)
    validate(saved)
  }
})
