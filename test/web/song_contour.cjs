'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { host } = require('./support/host.cjs')
const { build } = require('../../src/editor/model/create.js')
const { addPart, addMod, route, insert } = require('../../src/editor/model/compose.js')
const { contour } = require('../../src/editor/model/contour.js')
const { media } = require('../../src/editor/model/material.js')
const {
  contourModes,
  contourClocks,
  fields,
  songContour
} = require('../../src/knf/patch/catalog.js')

const mode = (name) => Object.keys(contourModes).indexOf(name)
const clock = (name) => Object.keys(contourClocks).indexOf(name)
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.002, a + ' vs ' + b)

function tide() {
  const p = build('Tide')
  const part = addPart(p, 'osc', 'Zinc', '', { shape: 0 }, { r: 16 })
  const m = addMod(p, 'contour', 'Swell', {
    mode: mode('bounce'),
    clock: clock('song'),
    time: 500,
    sync: 1
  })
  m.line.held = [
    { at: 0, level: 0 },
    { at: 1, level: 1 }
  ]
  m.line.loop = 0
  route(p, m, part.sources[0], 'pitch', 12)
  return { p, m, part }
}

const seek = (a, beat, bpm = 120, seconds = beat / 2) =>
  a.post({ type: 'transport', playing: true, beat, seconds, bpm })

test('Song starts from the transport across count-in, seeks, tempo changes and late notes', () => {
  const { p, m, part } = tide()
  const a = host(p)
  const at = (ms, x) => {
    a.run(ms)
    const info = a.info()
    near(info.cursor[m.id], x)
    if (!info.count) return
    near(info.x[m.id], x)
    near(info.controls[part.sources[0].id][fields.osc.indexOf('pitch')] / 12, x)
  }
  seek(a, -0.5)
  at(10, 0.48)
  a.on()
  at(100, 0.28)
  a.on(56, 'b')
  at(5, 0.27)
  seek(a, 2.25, 60, 0.35)
  at(50, 0.3)
  a.change(m, 'sync', 0)
  at(10, 0.82)
  a.change(m, 'clock', clock('key'))
  a.run(10)
  near(a.info().x[m.id], 0.15)
  assert.equal(a.info().cursor[m.id], undefined)
  a.change(m, 'clock', clock('song'))
  at(10, 0.86)
})

test('a song loop plays its entrance once and closes on the marked value', () => {
  const { p, m } = tide()
  m.mode = mode('loop')
  m.line.held.splice(1, 0, { at: 0.5, level: 0.25 }, { at: 0.75, level: 1 })
  m.line.loop = 1
  assert.equal(contour.releases(m), false)
  const recalled = media.open(media.pack(p)).patch
  const a = host(recalled)
  a.on()
  for (const [beat, at] of [
    [0.25, 0.25],
    [3.125, 0.625],
    [-0.0625, 0.9375]
  ]) {
    seek(a, beat)
    a.run(2)
    const { cursor, x } = a.info()
    near(cursor[m.id], at + 0.004)
    const position = cursor[m.id]
    near(x[m.id], position < 0.5 ? position * 0.5 : 1 - Math.abs(position - 0.75) * 3)
  }
  for (const key of ['scan', 'trigger', 'hits'])
    assert.equal(songContour({ ...m, mode: mode(key) }), false)
  a.change(m, 'mode', mode('scan'))
  a.change(m, 'seek', 25)
  a.run(8)
  near(a.info().x[m.id], 0.125)
  assert.equal(a.info().cursor[m.id], undefined)
})

test('delay returns keep following the curve after the last key has gone', () => {
  const { p, m } = tide()
  const echo = insert(p, null, 'echo', { mix: 0, time: 420 })
  route(p, m, echo, 'mix', 100)
  const a = host(p)
  seek(a, 0.1)
  a.on()
  a.run(45)
  a.off()
  const check = (at) => {
    const info = a.info()
    assert.equal(info.count, 0)
    near(info.cursor[m.id], at)
    near(info.controls[echo.id][fields.echo.indexOf('mix')] / 100, at)
  }
  a.run(60)
  check(0.31)
  const tail = a.run(340)
  check(0.99)
  assert.ok(tail.some((x) => Math.abs(x) > 0.04))
})
