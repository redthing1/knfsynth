'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { engine, library, renderNote } = require('./setup.cjs')
const { audioLinks, oscillators } = require('../../src/knf/patch/catalog.js')
const { copy } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { sourceChoice } = require('../../src/editor/model/choices.js')
const { media } = require('../../src/editor/model/material.js')
const { playback } = require('../../src/host/playback.js')

const sound = (key) => new Session(library.get(key).open().patch)

test('each offered input opens at the same tuning and survives one edit and a round trip', () => {
  for (const kind of oscillators) {
    for (const [mode, link] of audioLinks.entries()) {
      const s = sound('init')
      const restore = copy(s.p)
      const part = s.group[0]
      const target = part.sources[0]
      const choice = sourceChoice(s, part, kind, target, mode)
      const trial = choice.hear()
      assert.deepEqual(s.p, restore)
      assert.equal(s.state.past.length, 0)
      const source = choice.commit()
      assert.equal(source.to, target.id)
      assert.equal(source.level, 0)
      assert.equal(source.link, mode)
      assert.equal((source.ratio ?? 1) * 2 ** (source.pitch / 12), link.id === 'sync' ? 0.5 : 2)
      assert.deepEqual(trial.patch, s.p)
      assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)
      s.undo()
      assert.deepEqual(s.p, restore)
      s.undo(true)
      assert.deepEqual(s.p, trial.patch)
    }
  }
})

test('auditioning a kit source uses just the selected stroke in the existing part', () => {
  const s = sound('kit')
  const part = s.p.parts.find((b) => b.name === 'Wires')
  s.select(part.pad, 'B')
  const choice = sourceChoice(s, part, 'noise')
  const hit = (p, alt) => renderNote(p, { pad: part.pad, keys: [48], frames: 4096, alt })
  const before = [hit(s.p, false), hit(s.p, true)]
  const { patch, pad, parts, scope } = choice.hear()
  assert.equal(scope, 'B')
  assert.equal(pad.id, part.pad)
  assert.equal(parts[0].id, part.id)
  assert.deepEqual(hit(patch, false), before[0])
  assert.notDeepEqual(hit(patch, true), before[1])
  choice.commit()
  assert.deepEqual(s.p, patch)
})

test('a source audition can change during a held note without resetting it or its rhythm', async () => {
  const s = sound('lilt')
  const part = s.group[0]
  const player = engine(48000)
  const audio = playback({ started: true }, {})
  audio.attach(player.message)
  audio.program(s.p, '', { restart: true })
  await audio.hit({ key: 53, v: 117, id: 'held' })
  const block = () => {
    const a = new Float32Array(1536)
    player.render(a, new Float32Array(1536))
    assert.ok(a.some((x) => Math.abs(x) > 1e-4))
    return player.info()
  }
  const first = block()
  for (const [index, kind] of ['table', 'pulse', null].entries()) {
    const change = kind && sourceChoice(s, part, kind, part.sources[0], 1)
    audio.audition(change?.hear().patch ?? null)
    const tick = block()
    assert.equal(tick.count, 1)
    assert.ok(Math.abs(tick.age - first.age - 32 * (index + 1)) < 1e-6)
    assert.ok(tick.beats > first.beats)
  }
  audio.off('held', true)
  block()
  assert.deepEqual(s.p, s.initial[0])
})
