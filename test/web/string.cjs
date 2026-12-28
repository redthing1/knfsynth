'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, math, renderNote } = require('./setup.cjs')
const { validate } = require('../../src/editor/model/material.js')
const { replace } = require('../../src/editor/model/compose.js')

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
