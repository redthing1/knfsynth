'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, engine } = require('./setup.cjs')
const { addMod, addPart } = require('../../src/editor/model/compose.js')
const { Session } = require('../../src/editor/model/session.js')
const { repeatTarget } = require('../../src/editor/panels/repeat.js')
const { editor } = require('../../src/editor/workspace/context.js')

test('a part can edit its own accents without taking the shared MIDI return', () => {
  const p = library.get('init').open().patch
  const a = addPart(p, 'wave', 'Wire')
  const b = addPart(p, 'osc', 'Body')
  const rule = addMod(p, 'repeat', 'Pulse', { length: 16, accentLength: 3, channel: 3, playback: 0 })
  a.rule = rule.id
  rule.grid[1].pick = -1
  rule.grid[2].accent = 42
  const s = new Session(p)
  const v = { rule: rule.id, scroll: { [rule.id]: 95 } }
  editor.current = { s, v }
  const target = (part) => repeatTarget(s.byId.get(v.rule), s.byId.get(part.id))
  const split = () => target(b).menu().find((item) => item.name === 'Make independent')

  assert.ok(!split())
  target(b).toggle.action()
  assert.ok(target(a).selected && target(b).selected)
  split().action()
  const own = s.byId.get(v.rule)
  assert.equal(v.scroll[v.rule], 95)
  assert.equal(own.channel, 0)
  assert.equal(s.byId.get(rule.id).channel, 3)
  assert.deepEqual(own.grid, rule.grid)
  assert.equal(own.accentLength, 3)
  assert.deepEqual(s.group.map((part) => part.rule), [undefined, rule.id, own.id])
  assert.ok(!split())
  assert.ok(target(a).menu().some((item) => item.name === 'Edit Pulse'))
  s.reshape(own, (grid) => (grid[2].accent = 75))
  assert.equal(s.byId.get(rule.id).grid[2].accent, 42)
  s.undo()
  s.undo()
  assert.deepEqual(s.group.map((part) => part.rule), [undefined, rule.id, rule.id])
  assert.ok(!s.byId.has(own.id))
})

test('separating and redoing on held keys both inherit the current step and accent', () => {
  const p = library.get('init').open().patch
  const b = addPart(p, 'wave', 'Wire')
  const rule = addMod(p, 'repeat', 'Pulse', { length: 4, accentLength: 3 })
  b.rule = p.parts[0].rule = rule.id
  p.seq.bpm = 120
  const hits = []
  const player = engine(48000, (e) => {
    if (e.type === 'generated') hits.push([e.frame, e.rule, e.step])
  })
  const s = new Session(p, (type, edit) => {
    if (type === 'structure') player.message({ type: 'program', patch: s.p, phases: edit.phases })
  })
  const v = { rule: rule.id, scroll: {} }
  editor.current = { s, v }
  player.message({ type: 'program', patch: p, restart: true })
  player.message({ type: 'on', id: 'held', key: 48, v: 102 })
  const play = (n) => player.render(new Float32Array(n), new Float32Array(n))
  play(8456)
  const target = repeatTarget(s.byId.get(rule.id), s.byId.get(b.id))
  target.menu().find((item) => item.name === 'Make independent').action()
  const own = v.rule
  play(4096)
  s.undo()
  play(7250)
  s.undo(true)
  play(4800)
  assert.deepEqual(hits, [
    [0, rule.id, 0],
    [6000, rule.id, 1],
    [12000, rule.id, 2],
    [12000, own, 2],
    [18000, rule.id, 3],
    [24000, rule.id, 0],
    [24000, own, 0]
  ])
  assert.equal(player.info().accents[own], 1)
})
