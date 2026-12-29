'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { library } = require('./setup.cjs')
const { play, aligned, difference } = require('./support/stereo.cjs')
const { build, create } = require('../../src/editor/model/create.js')
const {
  addMod,
  addPart,
  addSource,
  insert,
  remove,
  route
} = require('../../src/editor/model/compose.js')
const { groups } = require('../../src/editor/model/groups.js')
const { branch } = require('../../src/editor/model/branch.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { copy } = require('../../src/editor/model/patch.js')
const { localParts, paste, copyParts } = require('../../src/editor/model/transfer.js')

const peak = (a) => a.reduce((v, n) => Math.max(v, Math.abs(n)), 0)
const sum = (a, b) => a.map((v, i) => v + b[i])

test('a bypassed delay stays dry until enabled on either side of Porcelain', () => {
  const { patch, other } = library.get('porcelain').open()
  for (const p of [patch, other]) {
    const effect = p.bus.find((m) => m.kind === 'echo')
    assert.equal(effect.on, 0)
    assert.ok(effect.mix > 0)
    const off = play(p)()
    effect.on = 1
    const on = play(p)()
    assert.ok(difference(off.samples, on.samples) > 0.001)
    remove(p, effect)
    assert.deepEqual(off.samples, play(p)().samples)
  }
})

test('a source copy meets the part in phase on either side of Amp and on the bus', () => {
  for (const where of ['before', 'after', 'bus']) {
    const p = build('Wire')
    const b = addPart(p, 'noise', 'Hit', '', { seed: 18, pan: 30 }, { wait: 3.7, a: 0.2 })
    p.main.level = -24
    const filter = insert(p, where === 'bus' ? null : b, 'transistor', { cut: 15800, mix: 50 })
    if (where === 'before') b.preAmp = 1
    const blended = play(p)(2541)

    filter.mix = 100
    const dry = groups.addReturn(p, 'Dry')
    groups.send(p, b, dry, { from: b.sources[0].id, level: 100 })
    const joined = play(p)(2541)
    for (const side of ['samples', 'right']) {
      assert.ok(peak(blended[side]) > 1e-4)
      assert.ok(difference(joined[side], sum(blended[side], blended[side])) < 1e-7)
    }
  }
})

test('a source can send its spectrum to several returns ahead of the part inserts', () => {
  const p = build('Sustain')
  const b = addPart(p, 'wave', 'Reed', '', { pan: 32, unison: 3 }, { wait: 8, a: 4, pan: -17 })
  const m = b.sources[0]
  p.main.level = -21
  const original = play(p)(5639)
  const matched = aligned(p)(5639)
  const first = groups.addReturn(p, 'Low')
  const second = groups.addReturn(p, 'High')
  const rest = groups.send(p, b, first, { from: m.id, outlet: 'rest', level: 100 })
  const band = groups.send(p, b, second, { from: m.id, outlet: 'band', level: 100 })
  const full = groups.send(p, b, first, { from: m.id, level: 100 })
  assert.equal(groups.send(p, b, first, { from: m.id, outlet: 'rest' }), rest)
  assert.deepEqual(groups.connections(p, first), [rest, full])
  addSource(p, b, 'osc', { pitch: 17 })
  const drive = insert(p, b, 'drive', { drive: 29 })
  const low = play(p, rest)(5639),
    high = play(p, band)(5639),
    reed = play(p, full)(5639)
  for (const channel of ['samples', 'right']) {
    assert.ok(peak(high[channel]) > 1e-5)
    assert.ok(peak(low[channel]) > 1e-5)
    assert.ok(difference(matched[channel], reed[channel]) < 1e-7)
    assert.ok(difference(reed[channel], sum(low[channel], high[channel])) < 1e-7)
  }
  const all = play(p)(5639)
  full.on = 0
  const pair = play(p)(5639)
  for (const channel of ['samples', 'right'])
    assert.ok(difference(all[channel], sum(pair[channel], reed[channel])) < 1e-7)
  drive.on = 0
  full.on = 1
  const direct = play(p, full)(5639)
  for (const channel of ['samples', 'right'])
    assert.ok(difference(original[channel], direct[channel]) < 1e-7)
})

test('a send follows the chosen source through split, duplicate and delete', () => {
  const p = build('Pair')
  const b = addPart(p, 'wave')
  const m = b.sources[0]
  const lane = groups.addReturn(p, 'Send')
  const send = groups.send(p, b, lane, { from: m.id, level: 62 })
  route(p, addMod(p, 'macro', 'Wet'), send, 'level', 23)
  const original = play(p)(3600).samples
  const upper = branch.split(p, b, m)
  assert.equal(b.sends[1].from, upper.id)
  assert.ok(difference(original, play(p)(3600).samples) < 1e-7)
  const twin = paste(p, localParts(p, [b]), '', true)
  assert.deepEqual(
    twin.sends.map((s) => s.from),
    twin.sources.map((s) => s.id)
  )
  assert.equal(copyParts(p, [twin]).parts[0].sends, undefined)
  remove(p, upper)
  assert.deepEqual(b.sends, [send])
  const bad = copy(p)
  bad.parts[0].sends[0].from = twin.sources[0].id
  assert.throws(() => validate(bad))
  groups.remove(p, lane)
  assert.equal(twin.sends, undefined)
  validate(p)
})

test('old send assignments open as ordinary feed levels and an insert', () => {
  const old = build('Ring')
  const b = addPart(old, 'wave')
  const m = b.sources[0]
  old.echo = create('echo', 'echo', 'Echo', { time: 145, level: -8 })
  delete old.echo.mix
  b.amp.send = 0
  m.high = 36
  const assigned = route(old, addMod(old, 'macro', 'Wet'), b.amp, 'pan', 17)
  assigned.key = 'send'
  const band = route(old, addMod(old, 'macro', 'Air'), m, 'pan', 25)
  band.key = 'high'
  const stored = [b.amp.id + '.send', m.id + '.high', 'echo.time']
  old.views = [{ name: 'Tail', pad: '', fields: stored }]
  const { patch: p } = media.open(old)
  assert.equal(p.echo, undefined)
  const [part] = p.parts
  const [normal, high] = part.sends
  assert.equal(normal.level, 0)
  assert.equal(high.level, 36)
  assert.equal(high.from, m.id)
  assert.equal(high.outlet, 'band')
  const [lane] = groups.targets(p)
  const [delay] = lane.fx
  assert.equal(delay.mix, 100)
  assert.equal(delay.time, 145)
  assert.equal(delay.level, -8)
  assert.equal(part.amp.send, undefined)
  assert.equal(part.sources[0].high, undefined)
  assert.deepEqual(p.views[0].fields, [
    normal.id + '.level',
    high.id + '.level',
    delay.id + '.time'
  ])
  assert.deepEqual(
    p.links.map((l) => [l.to, l.key]),
    [
      [normal.id, 'level'],
      [high.id, 'level']
    ]
  )
  validate(p)
  assert.ok(peak(play(p, delay)().samples) > 1e-5)
})

test('a wet tap isolates the return independently of Mix and the insert switch', () => {
  for (const kind of ['chorus', 'room', 'echo']) {
    const p = build('Fog')
    addPart(p, 'osc', 'Body', '', { pitch: -12 }, { a: 0.2, s: 92 })
    const effect = insert(p, null, kind, { mix: 100 })
    const whole = play(p, effect)(24000)
    effect.mix = 0
    const silentMix = play(p, effect, 'wet')(24000)
    const dry = play(p)(24000)
    effect.on = 0
    const bypassed = play(p, effect, 'wet')(24000)
    const off = play(p)(24000)
    for (const channel of ['samples', 'right']) {
      assert.ok(peak(whole[channel]) > 1e-5, kind)
      assert.deepEqual(silentMix[channel], whole[channel])
      assert.deepEqual(bypassed[channel], whole[channel])
      assert.deepEqual(dry[channel], off[channel])
    }
  }
})

test('Porcelain headphones hear the first repeat at the displayed times on either side', () => {
  const { patch, other } = library.get('porcelain').open()
  for (const p of [patch, other]) {
    const delay = p.bus.find((m) => m.kind === 'echo')
    const heard = play(p, delay, 'wet')(33000)
    for (const [samples, time] of [
      [heard.samples, delay.time],
      [heard.right, delay.time * (1 + delay.spread * 0.006)]
    ]) {
      const start = Math.floor(time * 48)
      assert.equal(peak(samples.subarray(480, start)), 0)
      assert.ok(peak(samples.subarray(start, start + 7600)) > 0.00001)
    }
    delay.on = 1
    const after = play(p, delay, 'wet')(33000)
    assert.deepEqual(after.samples, heard.samples)
    assert.deepEqual(after.right, heard.right)
  }
})
