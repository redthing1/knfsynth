'use strict'
const { engine } = require('../setup.cjs')
const { nodeNumber } = require('../../../src/host/commands.js')
const { copy } = require('../../../src/editor/model/patch.js')

const host = (p, sr = 48000) => {
  const events = []
  const a = engine(sr, (m) => events.push(m)),
    post = (m) => a.message(m)
  const change = (m, key, value, scope = '') =>
    post({ type: 'panel', changes: [{ id: m.id, key, value, scope }] })
  const on = (key = 48, id = 'a', v = 110, other = {}) => post({ type: 'on', key, v, id, ...other })
  const off = (id = 'a') => post({ type: 'off', id })
  const render = (n, block = 128) => {
    const l = new Float32Array(n),
      r = new Float32Array(n)
    for (let i = 0; i < n; i += block) a.render(l.subarray(i, i + block), r.subarray(i, i + block))
    return [l, r]
  }
  const run = (ms) => render(Math.round((sr * ms) / 1000))[0]
  const keep = (id) => {
    const samples = new Float32Array(Math.ceil(sr * 0.32))
    return samples.slice(0, a.heldAudio(nodeNumber(id), samples))
  }
  post({ type: 'program', patch: copy(p), restart: true })
  return { run, render, keep, post, on, off, info: a.info, change, events, sr }
}

module.exports = { host }
