'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, math, renderNote } = require('./setup.cjs')
const { amplitude, rate } = require('./support/overlap.cjs')
const { validate } = require('../../src/editor/model/material.js')
const { replace } = require('../../src/editor/model/compose.js')

test('The bow map follows the root through a harmonic and a change of contact point', () => {
  const patch = library.get('init').open().patch
  const part = patch.parts[0]
  replace(patch, part.sources[0], 'bow')
  const bow = part.sources[0]
  const stroke = (speed, force, position) => {
    Object.assign(bow, { speed, force, position })
    const response = math.bowMap(bow, 57, rate, 33)
    const index = (32 * force) / (Math.abs(speed) + force)
    const note = renderNote(patch, { rate, keys: [57], frames: rate })
    return { light: response[index], root: amplitude(note, 220), octave: amplitude(note, 440) }
  }

  const light = stroke(75, 25, 12)
  assert.ok(light.octave > 5 * light.root && light.octave > 0.01)
  const stopped = stroke(37.5, 62.5, 6)
  const clear = stroke(-37.5, 62.5, 12)
  assert.ok(clear.root > 0.01 && stopped.root < clear.root * 0.1)
  assert.ok(clear.light > 5 * Math.max(light.light, stopped.light))
})

test('String shows the position notches and actual upper-mode loss at a played note', () => {
  const modes = (position, damp = 6) =>
    math.stringModes({ position, damp, decay: 1400 }, 57, 48000, 8)
  for (const n of [2, 3, 4, 5, 6, 8]) {
    const bars = modes(100 / n)
    assert.ok(bars[n - 1].level < 0.001)
    assert.ok(bars[n - 2].level > 0.3)
  }
  const normal = modes(25)
  const muted = modes(25, 95)
  for (const a of [normal, muted]) {
    assert.ok(Math.abs(a[0].frequency - 220) < 0.001)
    assert.ok(Math.abs(a[0].decay - 1400) < 0.2)
  }
  assert.ok(muted[6].decay < normal[6].decay / 15)
  assert.ok(muted[1].level > 0.99)
})

test('A stiffer string stretches the ringing modes past the same pick notch', () => {
  const string = { position: 17.3, damp: 22, decay: 1860 }
  const modes = (stiffness) => math.stringModes({ ...string, stiffness }, 60, 48000, 8)
  const loose = modes(0)
  const stiff = modes(100)

  assert.ok(Math.abs(stiff[0].frequency - loose[0].frequency) < 0.001)
  assert.ok(Math.abs(stiff[0].decay - loose[0].decay) < 0.1)
  assert.ok(stiff[7].frequency > 1.2 * loose[7].frequency)
  assert.ok(stiff[7].decay < 0.6 * loose[7].decay)
  assert.ok(loose[4].level > loose[5].level)
  assert.ok(stiff[4].level < stiff[5].level)

  // opening a patch saved before stiffness should also clear the preview.
  assert.deepEqual(math.stringModes(string, 60, 48000, 8), loose)
})

test('A string and a resonator keep the same note and remember their own geometry', () => {
  const p = library.get('thrum').open().patch
  const part = p.parts[0]
  const string = part.fx[0]
  const play = () => renderNote(p, { keys: [57], frames: 24000 })
  const original = play()
  assert.ok(original.slice(15000).some((x) => Math.abs(x) > 0.0001))
  const links = p.links.filter((l) => l.to === string.id && l.key === 'tune')
  assert.ok(links.length)
  replace(p, string, 'body')
  validate(p)
  const body = part.fx[0]
  assert.equal(body.tune, string.tune)
  assert.deepEqual(
    p.links.filter((l) => l.to === body.id && l.key === 'tune'),
    links
  )
  body.position = 80
  replace(p, body, 'string')
  validate(p)
  assert.deepEqual(play(), original)
  replace(p, part.fx[0], 'body')
  assert.equal(part.fx[0].position, 80)
})
