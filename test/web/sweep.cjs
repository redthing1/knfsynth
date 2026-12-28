'use strict'
const test = require('node:test')
const a = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { replace, insert, route: addRoute } = require('../../src/editor/model/compose.js')
const { create } = require('../../src/editor/model/create.js')
const { validate } = require('../../src/editor/model/material.js')
const { copy, incoming, lookup, read } = require('../../src/editor/model/patch.js')
const { evaluate, measure } = require('./support/response.cjs')
test('Small-signal plots agree with measured amplitude and phase at all taps', () => {
  for (const rate of [32000, 44100, 48000, 96000])
    for (const poles of [0, 1, 2]) {
      const m = create('ladder', 'n1', 'Test', {
        poles,
        mix: 72,
        cut: 1400,
        q: 62,
        push: 7,
        trim: 3.5
      })
      for (const f of [148, 1100, 5800]) {
        const v = measure(m, f, 0.00001, rate)
        a.ok(v.error < 0.00001, poles + ' ' + f + ' ' + v.error)
      }
      const strong = measure(m, 1100, 1, rate)
      a.ok(strong.error > 0.05)
    }
})
test('Sweeps are matched in aggregate without hiding level variation at new keys', () => {
  const { tuned, fresh } = evaluate()
  a.ok(Math.abs(tuned.diff) < 0.005)
  a.ok(Math.abs(fresh.diff) < 0.2)
  a.ok(fresh.levels.some((x) => x.diff < -1))
  a.ok(tuned.levels.every((x) => x.relativeDelta > -10))
})
test('Swapping filter engines preserves shared cutoff gestures and parks exclusive changes', () => {
  const p = library.get('sweep').open().patch,
    m = p.parts[0].fx[0],
    id = m.id
  const before = copy(incoming(p, id, 'cut'))
  m.trim = -3
  m.key = 92
  m.mix = 54
  m.type = 4
  replace(p, m, 'ladder')
  a.equal(m.key, 92)
  a.equal(m.mix, 54)
  a.equal(m.trim, 2.84)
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
  const p = library.get('sweep').open().patch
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
