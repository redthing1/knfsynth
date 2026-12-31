'use strict'
const { engine, math, library } = require('../setup.cjs')
const { addPad, addPart } = require('../../../src/editor/model/compose.js')
const { build } = require('../../../src/editor/model/create.js')

// Use the three drawings as separate drum strokes with short, fixed durations.
function partialKit() {
  const p = build('Partial kit', 'Drum')
  const { parts } = library.get('sprocket').open().patch
  for (const [i, { name, sources }] of parts.entries()) {
    const key = [60, 62, 57][i]
    const time = 36 + 16 * i
    const pad = addPad(p, name, key)
    const source = { partials: sources[0].partials, time, root: key }
    const b = addPart(p, 'bank', name, pad.id, source, { d: time, length: time })
    p.local[pad.id + 'B'] = { [b.amp.id + '.level']: -6 }
  }
  return p
}

// run the actual instrument at arbitrary host block sizes.
function render(m, frequency, samples, block = 128, rate = 48000) {
  const patch = build('Partial test')
  const part = addPart(patch, 'bank', 'Bank', '', {}, { a: 0.1, d: 0.1, s: 100 })
  const source = part.sources[0]
  Object.assign(source, m, { id: source.id })

  const player = engine(rate)
  player.message({ type: 'program', patch, restart: true })
  player.message({ type: 'bend', value: 12 * Math.log2(frequency / math.hz(m.root)) })
  player.message({ type: 'on', id: 'key', key: m.root, v: 100 })

  const out = new Float32Array(samples)
  const right = new Float32Array(block)
  for (let i = 0; i < samples; i += block) {
    const n = Math.min(block, samples - i)
    player.render(out.subarray(i, i + n), right.subarray(0, n))
  }
  return { out, position: player.info().cursor[source.id] }
}

function synth(...args) {
  return render(...args).out
}

function error(reference, actual, scale = 1) {
  let power = 0,
    delta = 0
  for (let i = 0; i < reference.length; i++) {
    power += reference[i] ** 2
    delta += (reference[i] - scale * actual[i]) ** 2
  }
  return power ? Math.sqrt(delta / power) : delta === 0 ? 0 : Infinity
}
module.exports = { error, synth, render, partialKit }
