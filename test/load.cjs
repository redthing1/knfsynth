// run against the packaged player, outside the audio callback. wall clock
// distributions are observations on this machine, never a pass/fail threshold.
'use strict'

const assert = require('node:assert/strict')
const { performance } = require('node:perf_hooks')
const M = require('./web/setup.cjs')
const rate = 48000
const block = 128
const budget = (1000 * block) / rate

function workload(M, mode) {
  const patch = M.library.get('crowded').open().patch
  const keys = [48, 55, 60, 64]
  Object.assign(patch.seq, { bpm: 120, steps: 32, swing: 0, events: [] })
  const motion = M.addMod(patch, 'lfo', 'Sweep', { rate: 8, clock: 0 })
  for (const part of patch.parts)
    for (const effect of part.fx) {
      if (M.filterEngines.includes(effect.kind)) M.route(patch, motion, effect, 'cut', 9)
    }

  const add = (step, key, hold) => M.addEvent(patch, step, { key, v: 96, hold })
  if (mode === 'hold') for (const key of keys) add(0, key, 32)
  if (mode === 'single') for (let i = 0; i < 32; i++) add(i, keys[i % 4], 0.75)
  if (mode === 'chord') for (let i = 0; i < 32; i += 2) for (const key of keys) add(i, key, 1.5)
  return patch
}

// prepare edits in the editor's time. measure only what runs in the worklet.
function commands(patch, action) {
  const packets = []
  const encode = M.encodeTo((data) => packets.push(data))
  encode({ type: 'program', patch, restart: true })
  packets.length = 0

  if (action === 'cutoff') {
    const id = patch.parts[0].fx[0].id
    for (const value of [1500, 1860])
      encode({ type: 'panel', changes: [{ id, key: 'cut', value }] })
  }
  if (action === 'phrase') {
    const alt = M.copy(patch)
    M.addEvent(alt, 1, { key: 105 })
    encode({ type: 'phrase', patch: alt })
    encode({ type: 'phrase', patch })
  }
  if (action === 'exchange') {
    const alt = M.copy(patch)
    M.replace(alt, alt.parts[0].fx[0], 'ladder')
    encode({ type: 'program', patch: alt })
    encode({ type: 'program', patch })
  }
  assert.equal(packets.length, 2)
  return packets
}

function measure(name, patch, held = false, action) {
  const player = M.runtime(M.wasmModule(), rate, M.nodeIds)
  const send = M.encodeTo(player.message)
  send({ type: 'program', patch, restart: true })
  const left = new Float32Array(block),
    right = new Float32Array(block)
  if (held) {
    for (let i = 0; i < 16; i++) send({ type: 'on', id: 'k' + i, key: 45 + 3 * i, v: 96 })
    for (let i = 0; i < 375; i++) player.render(left, right)
  } else send({ type: 'loop', play: true })

  const edits = action && commands(patch, action)
  const inbox = M.delivery(player, assert.fail)

  const times = new Float64Array(held ? 875 : (4 * rate) / block)
  let peak = 0,
    voices = 0,
    energy = 0,
    late = 0
  for (let i = 0; i < times.length; i++) {
    const start = performance.now()
    if (edits) inbox.receive(edits[i % edits.length])
    inbox.advance()
    player.render(left, right)
    times[i] = performance.now() - start
    if (times[i] > budget) late++
    const count = player.info().count
    if (action) assert.equal(count, 16)
    voices += count
    for (let j = 0; j < block; j++) {
      peak = Math.max(peak, Math.abs(left[j]), Math.abs(right[j]))
      energy += left[j] ** 2 + right[j] ** 2
    }
  }
  assert.ok(peak > 0 && Number.isFinite(energy) && voices > 0)
  times.sort()
  const ms = (q) => Number(times[Math.floor(q * (times.length - 1))].toFixed(3))
  return {
    name,
    voices: +(voices / times.length).toFixed(1),
    median: ms(0.5),
    p99: ms(0.99),
    max: ms(1),
    late,
    blocks: times.length,
    energy: +energy.toFixed(3)
  }
}

if (require.main === module) {
  console.log(`${block} frames at ${rate} Hz, ${budget.toFixed(3)} ms per block`)
  for (let i = 0; i < 3; i++) {
    const rows = ['glass', 'crowded'].map((key) =>
      measure(key, M.library.get(key).open().patch, true)
    )
    if (process.argv.includes('--edits')) {
      for (const action of ['cutoff', 'phrase', 'exchange'])
        rows.push(measure(action, M.library.get('crowded').open().patch, true, action))
    }
    for (const mode of ['hold', 'single', 'chord']) rows.push(measure(mode, workload(M, mode)))
    console.table(rows)
  }
}

module.exports = workload
