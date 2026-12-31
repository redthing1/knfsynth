'use strict'
const { engine } = require('../setup.cjs')
const { validate } = require('../../../src/editor/model/material.js')

const { copy } = require('../../../src/editor/model/patch.js')
const { groups } = require('../../../src/editor/model/groups.js')
const { insert } = require('../../../src/editor/model/compose.js')

function play(patch, probe, band = '', index = 0, strike) {
  validate(patch)
  const audio = engine(48000)
  const post = audio.message
  post({ type: 'program', patch, restart: true })
  if (probe) post({ type: 'listen', id: probe.id, band, index, strike })
  post({ type: 'on', key: 48, v: 109, id: 'hit' })
  return (frames = 18000) => {
    const samples = new Float32Array(frames)
    const right = new Float32Array(frames)
    for (let i = 0; i < frames; i += 128)
      audio.render(samples.subarray(i, i + 128), right.subarray(i, i + 128))
    return { samples, right, post, info: audio.info }
  }
}

// a silent parallel insert gives this dry reference the same converter phase.
function aligned(p) {
  const reference = copy(p)
  insert(reference, groups.add(reference, [], 'Empty'), 'drive')
  return play(reference)
}

function difference(a, b) {
  let peak = 0
  for (const [i, sample] of a.entries()) peak = Math.max(peak, Math.abs(sample - b[i]))
  return peak
}

module.exports = { play, aligned, difference }
