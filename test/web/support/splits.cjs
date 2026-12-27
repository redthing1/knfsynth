'use strict'
const { renderNote, library } = require('../setup.cjs')
const { copy } = require('../../../src/editor/model/patch.js')
const { Session } = require('../../../src/editor/model/session.js')
const rms = (xs) => Math.sqrt(xs.reduce((s, v) => s + v * v, 0) / xs.length)
const diff = (a, b) => rms(a.map((v, i) => v - b[i]))
function sound(p, name, velocity, only = '') {
  const d = p.pads.find((pad) => pad.name === name)
  if (only) {
    p = copy(p)
    for (const b of p.parts) if (b.name !== only) b.on = 0
  }
  return renderNote(p, { rate: 44100, frames: 22050, keys: [d.key], velocity, pad: d.id })
}
function compare() {
  const base = library.get('hold').open().patch,
    s = new Session(base),
    edge = s.group[2]
  s.update(edge, 'velLow', 95)
  const rows = []
  for (const v of [66, 94, 95, 108, 109, 127]) {
    const dry = (patch) => sound(patch, 'Snare', v, 'Shell')
    const snare = (patch) => sound(patch, 'Snare', v)
    const a = snare(base),
      b = snare(s.p)
    rows.push({
      v,
      old: rms(a),
      moved: rms(b),
      difference: diff(a, b),
      shell: diff(dry(base), dry(s.p))
    })
  }
  const original = sound(s.p, 'Kick', 105)
  const beater = s.p.parts.find((b) => b.name === 'Beater')
  s.reshape(beater.sources[0], (a) => (a.id = 'deepTap'))
  const body = (patch) => sound(patch, 'Kick', 105, 'Body')
  const kick = {
    difference: diff(original, sound(s.p, 'Kick', 105)),
    body: diff(body(base), body(s.p))
  }
  return { rows, kick }
}
module.exports = { compare, sound, diff }
