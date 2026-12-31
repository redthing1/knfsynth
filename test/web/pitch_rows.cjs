'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
require('./setup.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addEvent, addPart, addPad } = require('../../src/editor/model/compose.js')
const { copy } = require('../../src/editor/model/patch.js')
const { melodies } = require('../../src/editor/model/pitch_rows.js')
const { fitOctaves, fitPhrase } = require('../../src/editor/model/scales.js')
const { Session } = require('../../src/editor/model/session.js')

test('a phrase follows the selected note, repeats and highest or lowest voice', () => {
  const p = build('Keys')
  addPart(p)
  const note = (step, key, v) => addEvent(p, step, { key, v })
  note(8, 67, 71)
  note(0, 64, 100)
  note(4, 64, 91)
  const start = note(4, 57, 81)
  note(8, 55, 123)
  note(0, 60, 95)
  const before = copy(p)
  const s = new Session(p)
  const pitches = (view) => melodies(s, null, view)[0].pitches
  assert.deepEqual(pitches(), [0, 0, -9])
  assert.deepEqual(pitches({ event: start.id }), [0, -2, 7])
  assert.deepEqual(pitches({ event: start.id, noteLane: 'high' }), [0, 3, 0])
  assert.deepEqual(pitches({ noteLane: 'low' }), [0, -3, -5])
  assert.deepEqual(s.p, before)
})

test('a drum melody comes from one pitch lane and ignores unpitched pads', () => {
  const p = build('Skin', 'Drum')
  const shell = addPad(p, 'Skin', 39),
    stick = addPad(p, 'Stick', 51)
  addPart(p, 'osc', 'Skin', shell.id)
  addPart(p, 'noise', 'Stick', stick.id)
  for (const [i, pitch] of [2, 5, 2, 0].entries()) {
    for (const pad of [shell, stick])
      addEvent(p, 4 * i, { pad: pad.id, key: pad.note, pitch: pad === shell ? pitch : 0 })
  }
  const s = new Session(p)
  assert.deepEqual(melodies(s), [{ name: 'Skin', pitches: [0, 3, 0, -2] }])
})

test('a missing register can shift the whole line without splitting it', () => {
  const onBars = (n) => (n === 0 ? [-1, 1] : [1, 2])
  assert.deepEqual(fitOctaves([0, 7, 3], 4, onBars), [12, 19, 15, 12])
  assert.equal(
    fitOctaves([0, 7], 4, (n) => (n === 0 ? [0] : [])),
    undefined
  )
})

test('an octave shift keeps a whole line together where possible and never clips a note', () => {
  const line = [0, -5, -2, 0]
  const range = (n, lo, hi) => Array(n).fill([lo, hi])
  assert.deepEqual(fitPhrase(line, range(4, -12, 12)), line)
  assert.deepEqual(fitPhrase(line, range(5, 0, 12)), [12, 7, 10, 12, 12])
  assert.deepEqual(fitPhrase(line, range(5, 0, 8)), undefined)
  assert.deepEqual(
    fitPhrase(
      [0, 7, 12, 14, 19],
      [
        [0, 0],
        [0, 24],
        [7, 31],
        [12, 36],
        [16, 40],
        [19, 43],
        [22, 46],
        [24, 48]
      ]
    ),
    [0, 7, 12, 14, 19, 24, 31, 36]
  )
})
