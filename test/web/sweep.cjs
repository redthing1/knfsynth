'use strict'
const test = require('node:test')
const a = require('node:assert/strict')
const M = require('./setup.cjs')
const { evaluate, measure } = require('./support/response.cjs')
test('Small-signal plots agree with measured amplitude and phase at all taps', () => {
  for (const rate of [32000, 44100, 48000, 96000])
    for (const poles of [0, 1, 2]) {
      const m = M.create('ladder', 'n1', 'Test', {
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
  const p = M.library.get('sweep').open().patch,
    m = p.parts[0].fx[0],
    id = m.id
  const before = M.copy(M.incoming(p, id, 'cut'))
  m.trim = -3
  m.key = 92
  m.mix = 54
  m.type = 4
  M.replace(p, m, 'ladder')
  a.equal(m.key, 92)
  a.equal(m.mix, 54)
  a.equal(m.trim, 2.81)
  a.equal(M.incoming(p, id, 'push')[0].from, 'pressure')
  a.deepEqual(M.incoming(p, id, 'cut'), before)
  m.cut = 500
  m.q = 87
  m.push = 25
  m.poles = 1
  M.replace(p, m, 'filter')
  a.equal(m.cut, 500)
  a.equal(m.q, 87)
  a.equal(m.type, 4)
  a.equal(m.trim, -3)
  a.deepEqual(M.incoming(p, id, 'cut'), before)
  a.equal(M.incoming(p, id, 'push').length, 0)
  const q = M.validate(M.copy(p)),
    f = M.lookup(q, id)
  M.replace(q, f, 'ladder')
  a.equal(f.push, 25)
  a.equal(f.poles, 1)
  a.equal(f.q, 87)
  a.deepEqual(M.incoming(q, id, 'cut'), before)
  M.validate(q)
})
test('Two controls named Type or Trim do not accidentally share a stroke or route', () => {
  const p = M.library.get('emptyKit').open().patch,
    b = p.parts[0],
    m = M.insert(p, b, 'filter'),
    id = m.id
  const scope = b.pad + 'B'
  const route = M.route(p, 'velocity', m, 'trim', 3)
  p.local[scope] = {
    [id + '.type']: 5,
    [id + '.trim']: -3,
    [id + '.cut']: 1215,
    [route.id + '.amount']: -6
  }
  M.replace(p, m, 'ladder')
  a.equal(M.read(p, m, 'trim', scope), 0)
  a.equal(M.read(p, m, 'cut', scope), 1215)
  M.replace(p, m, 'drive')
  a.equal(M.read(p, m, 'type', scope), 0)
  a.equal(M.read(p, m, 'trim', scope), -3)
  a.equal(M.lookup(p, route.id), undefined)
  M.validate(p)
  M.replace(p, m, 'ladder')
  M.replace(p, m, 'filter')
  a.equal(M.read(p, m, 'cut', scope), 1215)
  a.equal(M.read(p, m, 'type', scope), 5)
  a.equal(M.read(p, M.lookup(p, route.id), 'amount', scope), -6)
  M.validate(p)
})
