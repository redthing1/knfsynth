'use strict'
const { engine } = require('../setup.cjs')
const { copy } = require('../../../src/editor/model/patch.js')

const host = (p, sr = 48000) => {
  const events = []
  const a = engine(sr, (m) => events.push(m)),
    post = (m) => a.message(m)
  const change = (m, key, value, scope = '') =>
    post({ type: 'panel', changes: [{ id: m.id, key, value, scope }] })
  const on = (key = 48, id = 'a', v = 110, other = {}) => post({ type: 'on', key, v, id, ...other })
  const off = (id = 'a') => post({ type: 'off', id })
  const run = (ms) => {
    const n = Math.round((sr * ms) / 1000)
    const l = new Float32Array(n),
      r = new Float32Array(n)
    for (let i = 0; i < n; i += 128) a.render(l.subarray(i, i + 128), r.subarray(i, i + 128))
    return l
  }
  post({ type: 'program', patch: copy(p), restart: true })
  return { run, post, on, off, info: a.info, change, events, sr }
}

module.exports = { host }
