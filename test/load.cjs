// run against the packaged player, outside the audio callback. wall clock
// distributions are observations on this machine, never a pass/fail threshold.
'use strict'

const assert = require('node:assert/strict')
const { performance } = require('node:perf_hooks')
const { library, wasmModule } = require('./web/setup.cjs')
const { addMod, route, addEvent, replace } = require('../src/editor/model/compose.js')
const { copy } = require('../src/editor/model/patch.js')
const { delivery } = require('../src/host/wasm/delivery.js')
const { encodeTo } = require('../src/host/wasm/messages.js')
const { runtime } = require('../src/host/wasm/runtime.js')
const { filterEngines, limits, nodeIds } = require('../src/knf/patch/catalog.js')
const rate = 48000
const block = 128
const budget = (1000 * block) / rate

function workload(mode) {
  const patch = library.get('crowded').open().patch
  const keys = [48, 55, 60, 64]
  Object.assign(patch.seq, { bpm: 120, steps: 32, swing: 0, events: [] })
  const motion = addMod(patch, 'lfo', 'Sweep', { rate: 8, clock: 0 })
  for (const part of patch.parts)
    for (const effect of part.fx) {
      if (filterEngines.includes(effect.kind)) route(patch, motion, effect, 'cut', 9)
    }

  const add = (step, key, hold) => addEvent(patch, step, { key, v: 96, hold })
  if (mode === 'hold') for (const key of keys) add(0, key, 32)
  if (mode === 'single') for (let i = 0; i < 32; i++) add(i, keys[i % 4], 0.75)
  if (mode === 'chord') for (let i = 0; i < 32; i += 2) for (const key of keys) add(i, key, 1.5)
  return patch
}

// keep one note sounding while swapping an unrelated processor. each layer
// owns a different full-size drawing, so the first load still pays for all of them.
function largeTables() {
  const patch = library.get('crowded').open().patch
  const row = (make) => Array.from({ length: limits.partials }, (_, i) => make(i))
  for (const [layer, part] of patch.parts.entries()) {
    const source = part.sources[0]
    replace(patch, source, 'bank')
    source.partials = {
      offsets: row((i) => i / 2),
      group: row((i) => i % 2),
      points: Array.from({ length: limits.frames }, (_, frame) => ({
        at: frame / (limits.frames - 1),
        levels: row((i) => Number((Math.sin(frame + layer + 1 + i) ** 2 / (1 + i)).toFixed(4))),
        phases: row((i) => (((layer + 1 + i + frame * 9) % 99) - 49) / 100)
      }))
    }
  }
  return patch
}

// prepare edits in the editor's time. measure only what runs in the worklet.
function commands(patch, action) {
  const packets = []
  const encode = encodeTo((data) => packets.push(data))
  encode({ type: 'program', patch, restart: true })
  packets.length = 0

  if (action === 'cutoff') {
    const id = patch.parts[0].fx[0].id
    for (const value of [1500, 1860])
      encode({ type: 'panel', changes: [{ id, key: 'cut', value }] })
  }
  if (action === 'phrase') {
    const alt = copy(patch)
    addEvent(alt, 1, { key: 105 })
    encode({ type: 'phrase', patch: alt })
    encode({ type: 'phrase', patch })
  }
  if (action === 'exchange') {
    const alt = copy(patch)
    replace(alt, alt.parts[0].fx[0], 'ladder')
    encode({ type: 'program', patch: alt })
    encode({ type: 'program', patch })
  }
  assert.equal(packets.length, 2)
  return packets
}

function measure(name, patch, held = 0, action) {
  const player = runtime(wasmModule(), rate, nodeIds)
  const send = encodeTo(player.message)
  send({ type: 'program', patch, restart: true })
  const left = new Float32Array(block),
    right = new Float32Array(block)
  if (held) {
    for (let i = 0; i < held; i++) send({ type: 'on', id: 'k' + i, key: 45 + 3 * i, v: 96 })
    for (let i = 0; i < 375; i++) player.render(left, right)
  } else send({ type: 'loop', play: true })

  const edits = action && commands(patch, action)
  const inbox = delivery(player, assert.fail)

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
    if (action) assert.equal(count, held)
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
    const rows = ['sunroom', 'crowded'].map((key) =>
      measure(key, library.get(key).open().patch, 16)
    )
    if (process.argv.includes('--edits')) {
      for (const action of ['cutoff', 'phrase', 'exchange'])
        rows.push(measure(action, library.get('crowded').open().patch, 16, action))
      rows.push(measure('tables', largeTables(), 1, 'exchange'))
    }
    for (const mode of ['hold', 'single', 'chord']) rows.push(measure(mode, workload(mode)))
    console.table(rows)
  }
}

module.exports = workload
