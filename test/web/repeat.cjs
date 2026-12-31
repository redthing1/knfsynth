'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { engine, library, math } = require('./setup.cjs')
const { changes } = require('../../src/editor/model/changes.js')
const { addEvent, addPad, addPart, addMod, remove, route } = require('../../src/editor/model/compose.js')
const { build } = require('../../src/editor/model/create.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { lookup } = require('../../src/editor/model/patch.js')
const { repeat } = require('../../src/editor/model/repeat.js')
const { Session } = require('../../src/editor/model/session.js')
const { copyParts, paste } = require('../../src/editor/model/transfer.js')
const { midiPort } = require('../../src/host/wasm/midi.js')
const { limits, fields, defs } = require('../../src/knf/patch/catalog.js')

function split() {
  const p = build('Held keys')
  const core = addPart(p, 'osc', 'Core')
  const wire = addPart(p, 'wave', 'Wire')
  const rule = addMod(p, 'repeat', 'Ripple', { length: 4, accentLength: 3 })
  wire.rule = rule.id
  rule.grid[1].pitch = 7
  rule.grid[1].accent = 49
  rule.grid[2].action = 'rest'
  rule.grid[3].action = 'tie'
  p.seq.bpm = 120
  return { p, rule, core, wire }
}

test('only the end of a tied note sets its gate, including a tie over the wrap', () => {
  const { p, rule } = split()
  const gates = () => Array.from({ length: rule.length }, (_, i) => repeat.gate(rule, i))
  assert.deepEqual(gates(), ['edit', 'edit', 'silent', 'silent'])

  rule.grid[0].action = 'tie'
  rule.grid[0].gate = 40
  rule.grid[3].action = 'hit'
  rule.grid[3].gate = 11
  assert.deepEqual(gates(), ['edit', 'edit', 'silent', 'hold'])
  const { message, run, ends } = performance(p)
  message({ type: 'on', id: 'key', key: 48, v: 104 })
  run(27000)
  assert.deepEqual(
    ends.map((event) => event.frame),
    [10200, 26400]
  )

  for (const step of rule.grid) step.action = 'tie'
  assert.deepEqual(gates(), Array(4).fill('silent'))
})

function performance(p) {
  const notes = []
  const ends = []
  const player = engine(48000, (m) => {
    if (m.type === 'ended') ends.push(m)
    else if (m.type !== 'cycle') notes.push(m)
  })
  player.message({ type: 'program', patch: p, restart: true })
  function run(n) {
    const samples = new Float32Array(n)
    player.render(samples, samples.slice())
    assert.ok(samples.every(Number.isFinite))
    return player.info()
  }
  return { ...player, notes, ends, run }
}

test('a shared figure is one ordinary drawing with independent controls and undo', () => {
  const { p, core, wire, rule } = split()
  core.rule = rule.id
  const s = new Session(p)
  const mod = s.byId.get(rule.id)
  s.begin('Draw gates')
  s.reshape(mod, (grid) => {
    grid[0].gate = 22
  })
  s.reshape(mod, (grid) => {
    grid[1].gate = 37
  })
  s.finish()
  assert.equal(s.state.past.length, 1)
  assert.equal(changes(p, s.p).length, 1)
  const saved = media.pack(s.p)
  s.undo()
  assert.deepEqual(s.p, p)
  s.undo(true)
  assert.deepEqual(media.open(saved).patch, s.p)
  remove(s.p, s.byId.get(rule.id))
  for (const layer of s.p.parts) assert.equal(layer.rule, undefined)
  validate(s.p)
  assert.equal(wire.rule, rule.id)
})

test('copy a part with its playing rule, share in place or give a new patch a private copy', () => {
  const { p, wire, rule } = split()
  const data = copyParts(p, [wire], 'shared')
  const twin = paste(p, data, '', true)
  assert.equal(twin.rule, rule.id)
  assert.equal(p.mods.length, 1)
  const target = library.get('bass').open().patch
  const fresh = paste(target, data)
  assert.notEqual(fresh.rule, rule.id)
  assert.deepEqual(lookup(target, fresh.rule).grid, rule.grid)
  validate(p)
  validate(target)
})

test('held values follow a copied part and duplicate independently with its notes', () => {
  const { p, core, wire, rule } = split()
  const depth = addMod(p, 'macro', 'Depth')
  const pulse = addMod(p, 'lfo', 'Pulse', { clock: 2 })
  const base = addMod(p, 'macro', 'Base')
  route(p, pulse, wire.amp, 'level', 12, depth.id)
  route(p, base, core.amp, 'level', 12)
  repeat.hold(rule.grid[0], depth.id, 0)
  repeat.hold(rule.grid[0], pulse.id, -0.25)
  assert.deepEqual(
    repeat.holdTargets(p, rule).map((t) => t.source),
    [depth, pulse]
  )

  repeat.doubleLane(rule, 'notes')
  repeat.hold(rule.grid[4], depth.id, 1)
  assert.equal(rule.grid[0].holds[depth.id], 0)
  repeat.rotate(rule.grid, repeat.lane(rule, 'notes'), 1)
  assert.equal(rule.grid[5].holds[depth.id], 1)

  const target = library.get('bass').open().patch
  const part = paste(target, copyParts(p, [wire], 'shared'))
  const clone = lookup(target, part.rule)
  const link = target.links.find((l) => l.to === part.amp.id)
  assert.deepEqual(clone.grid[1].holds, { [link.from]: -0.25, [link.via]: 0 })
  remove(target, lookup(target, link.from))
  assert.deepEqual(clone.grid[1].holds, { [link.via]: 0 })
  validate(target)
})

test('the value belongs to this hit, even at zero, and free steps follow the macro', () => {
  const p = build('Pulse')
  p.seq.bpm = 120
  const a = addPart(
    p,
    'osc',
    'Tone',
    '',
    { shape: 0, restart: 1 },
    { a: 0.5, d: 0.2, s: 100, r: 6, level: -30 }
  )
  const rule = addMod(p, 'repeat', 'Tap', { length: 4 })
  const depth = addMod(p, 'macro', 'Depth', { value: 50 })
  a.rule = rule.id
  route(p, depth, a.amp, 'level', 20)
  repeat.hold(rule.grid[1], depth.id, 0)
  repeat.hold(rule.grid[2], depth.id, 1)
  const player = performance(media.open(media.pack(p)).patch)
  player.message({ type: 'on', id: 'one', key: 60, v: 96 })
  const out = new Float32Array(24000)
  player.render(out, out.slice())
  const levels = [0, 1, 2, 3].map((i) => {
    const samples = out.slice(i * 6000 + 400, i * 6000 + 3600)
    return 10 * Math.log10(samples.reduce((sum, v) => sum + v * v, 0))
  })
  for (const [i, db] of [0, -10, 10, 0].entries()) {
    assert.ok(Math.abs(levels[i] - levels[0] - db) < 0.02)
  }
})

test('reject a missing rule, bad ports and malformed hidden steps before playback', () => {
  for (const bad of [
    ({ core, wire }) => {
      wire.rule = core.id
    },
    ({ rule }) => {
      rule.length = 0
    },
    ({ rule }) => {
      rule.grid.pop()
    },
    ({ rule }) => {
      rule.grid[31].gate = 101
    },
    ({ rule }) => {
      rule.grid[31].pitch = 5.5
    },
    ({ rule }) => {
      rule.grid[31].accent = 0
    },
    ({ rule }) => {
      rule.grid[31].action = 'maybe'
    },
    ...[{ n0: 0 }, { n1: 0 }, { unknown: 1 }, []].map((holds) => ({ rule }) => {
      rule.grid[31].holds = holds
    }),
    ...[-46, 46, -0.1, null].map((offset) => ({ rule }) => {
      rule.grid[31].offset = offset
    }),
    ...[0, 1.5, limits.heldKeys + 1, null, 'up'].map((pick) => ({ rule }) => {
      rule.grid[31].pick = pick
    })
  ]) {
    const data = split()
    bad(data)
    assert.throws(() => validate(data.p))
  }
})

test('shifting one step keeps the cycle, accent order and gate proportions', () => {
  const { p, rule } = split()
  rule.swing = 20
  rule.grid[1].offset = 25
  rule.grid[1].gate = 50
  const { message, run, notes, ends } = performance(media.open(media.pack(p)).patch)
  message({ type: 'on', key: 43, v: 88, id: 'a' })
  run(33000)
  const edges = math.repeatEdges(rule, 2 * rule.length)
  const frames = Array.from(edges, (t) => Math.round(t * 24000))
  assert.deepEqual(notes.map((n) => n.frame), [frames[0], frames[1], frames[4], frames[5]])
  assert.deepEqual(
    notes.map(({ frame, key, accent }) => [frame, key, accent]),
    [
      [0, 43, 0],
      [8400, 50, 1],
      [24000, 43, 1],
      [32400, 50, 2]
    ]
  )
  assert.deepEqual(
    ends.map((e) => e.frame),
    [5880, 10200, 29880]
  )
})

test('the monitor follows both clocks, the actual attacks and the sustained layer', () => {
  const { p, rule, core, wire } = split()
  route(p, rule, core.amp, 'level', 3)
  const { message, run, notes } = performance(p)
  message({ type: 'on', key: 43, v: 88, id: 'a' })
  let info = run(5999)
  assert.deepEqual(info.parts, [core.id, wire.id])
  assert.equal(info.steps[rule.id], 0)
  assert.equal(info.accents[rule.id], 0)
  assert.equal(info.x[rule.id], 100 / 127)
  info = run(12)
  assert.equal(info.steps[rule.id], 1)
  assert.equal(info.x[rule.id], 49 / 127)
  assert.deepEqual(
    notes.map((n) => [n.rule, n.frame, n.step, n.root, n.key, n.v]),
    [
      [rule.id, 0, 0, 43, 43, 88],
      [rule.id, 6000, 1, 43, 50, 43]
    ]
  )
  info = run(18000)
  assert.equal(info.steps[rule.id], 0)
  assert.equal(info.accents[rule.id], 1)
  assert.equal(notes.length, 3)
  assert.deepEqual(
    notes.map((n) => [n.step, n.accent]),
    [
      [0, 0],
      [1, 1],
      [0, 1]
    ]
  )
  message({ type: 'off', id: 'a' })
  info = run(64000)
  assert.equal(info.steps[rule.id], undefined)
  assert.equal(notes.length, 3)
  assert.equal(info.count, 0)
})

test('capture the last complete ascending chord as one-key intervals and keep the accent cycle', () => {
  const { p, rule } = split()
  rule.order = 1
  rule.grid[2].action = 'hit'
  const s = new Session(p)
  const mod = s.byId.get(rule.id)
  const { message, run, notes } = performance(s.p)
  for (const key of [55, 47, 50]) message({ type: 'on', key, v: 100, id: 'k' + key })
  run(24001)
  const passes = s.state.passes
  for (const event of notes.slice(0, 2)) repeat.hear(passes, mod, event)
  assert.ok(repeat.capture(mod, passes.get(mod.id)).reason)
  for (const event of notes.slice(2)) repeat.hear(passes, mod, event)
  const take = repeat.capture(mod, passes.get(mod.id))
  assert.deepEqual(take, { root: 47, offsets: [0, 10, 8, null] })
  s.edit('Keep notes', () => repeat.imprint(mod, take))
  assert.equal(mod.accentLength, 3)
  const single = performance(s.p)
  single.message({ type: 'on', key: 59, v: 100, id: 'root' })
  single.run(18001)
  assert.deepEqual(
    single.notes.map((n) => n.key),
    [59, 69, 67]
  )
  assert.deepEqual(
    single.notes.map((n) => n.v),
    notes.slice(0, 3).map((n) => n.v)
  )
  s.undo()
  assert.deepEqual(s.p, p)
  s.compare(1)
  assert.equal(s.state.passes.size, 0)
})

test('capture does not silently collapse simultaneous chord tones or mix pads', () => {
  const { p, rule } = split()
  const { message, run, notes } = performance(p)
  for (const key of [40, 50]) message({ type: 'on', key, v: 90, id: 'k' + key })
  run(6010)
  const passes = new Map()
  for (const note of notes) repeat.hear(passes, rule, note)
  assert.match(repeat.capture(rule, passes.get(rule.id)).reason, /one note/)
  passes.clear()
  for (const note of [notes[0], notes[2]])
    repeat.hear(passes, rule, { ...note, pad: 'p' + note.step })
  assert.match(repeat.capture(rule, passes.get(rule.id)).reason, /single pad/)
})

test('capture one roll with the triggering pad and pitches relative to the tuned head', () => {
  const patch = library.get('ghosts').open().patch
  const pad = patch.pads.find((pad) => pad.name === 'Roll')
  const rule = patch.mods.find((mod) => mod.kind === 'repeat')
  const { message, run, notes } = performance(patch)
  message({ type: 'on', id: 'roll', key: pad.key, v: 98 })
  run(30000)

  const passes = new Map()
  for (const event of notes) {
    if (event.type === 'generated') repeat.hear(passes, rule, event)
  }
  const take = repeat.capture(rule, passes.get(rule.id))
  assert.equal(take.pad, pad.id)
  assert.equal(take.root, pad.note)
  assert.deepEqual(
    take.offsets,
    rule.grid.slice(0, rule.length).map((step) => step.pitch)
  )
})

test('a roll keeps its root when a drum interval crosses the MIDI boundary', () => {
  const p = build('High roll', 'Drum')
  const pad = addPad(p, 'Wood', 42)
  pad.note = 108
  const rule = addMod(p, 'repeat', 'Roll', { length: 2 })
  addPart(p, 'osc', 'Head', pad.id).rule = rule.id
  addEvent(p, 0, { pad: pad.id, key: pad.key, pitch: 24, hold: 4 })
  rule.grid[1].pitch = -12
  p.seq.bpm = 120
  const { message, run, notes } = performance(p)
  message({ type: 'loop', play: true })
  run(6100)
  const hits = notes.filter((n) => n.type === 'generated')
  assert.deepEqual(hits.map((n) => [n.root, n.key]), [[108, 127], [108, 120]])
})

test('rotating the notes moves a tie and its release without shifting a shorter accent cycle', () => {
  const { p, rule } = split()
  rule.grid[2].action = 'tie'
  rule.grid[2].gate = 32
  rule.grid[3].action = 'rest'
  rule.grid[4].pitch = 18
  const s = new Session(p)
  const m = s.byId.get(rule.id)
  const notes = repeat.lane(m, 'notes')
  const accents = repeat.lane(m, 'accents')
  const move = (lane, n) => s.reshape(m, (grid) => repeat.rotate(grid, lane, n))
  s.begin('Rotate')
  move(notes, 9)
  move(notes, -6)
  s.finish()
  assert.deepEqual(
    m.grid.slice(0, 4).map((x) => x.action),
    ['hit', 'tie', 'rest', 'hit']
  )
  assert.equal(m.grid[0].pitch, 7)
  assert.equal(m.grid[1].gate, 32)
  assert.equal(m.grid[1].accent, 49)
  assert.equal(m.grid[4].pitch, 18)
  move(accents, -1)
  assert.equal(m.grid[0].accent, 49)
  assert.equal(m.grid[0].pitch, 7)
  s.undo()
  s.undo()
  assert.deepEqual(s.p, p)
})

test('a timing edit travels with its note or rotates on its own', () => {
  const { p, rule } = split()
  const s = new Session(p)
  const m = s.byId.get(rule.id)
  const shift = repeat.cell(s, m, 1, 'offset')
  assert.equal(shift.value, 0)
  shift.set(-20)
  assert.equal(m.grid[1].offset, -20)
  repeat.rotate(m.grid, repeat.lane(m, 'notes'), 1)
  assert.equal(m.grid[2].pitch, 7)
  assert.equal(m.grid[2].offset, -20)
  repeat.rotate(m.grid, repeat.lane(m, 'shifts'), -1)
  assert.equal(m.grid[2].pitch, 7)
  assert.equal(m.grid[2].offset, undefined)
  repeat.doubleLane(m, 'notes')
  assert.equal(m.grid[5].offset, -20)
  shift.reset()
  assert.equal(m.grid[1].offset, undefined)
})

test('duplicate follows the note length until the accents have their own loop', () => {
  const { rule } = split()
  rule.accentLength = 0
  repeat.doubleLane(rule, 'notes')
  assert.equal(rule.length, 8)
  assert.equal(rule.accentLength, 0)
  assert.deepEqual(rule.grid.slice(4, 8), rule.grid.slice(0, 4))
  rule.grid[5].accent = 71
  assert.equal(rule.grid[1].accent, 49)

  rule.accentLength = 3
  repeat.doubleLane(rule, 'accents')
  assert.equal(rule.length, 8)
  assert.equal(rule.accentLength, 6)
  assert.equal(rule.grid[4].accent, 49)
  assert.equal(rule.grid[4].pitch, 0)
  repeat.doubleLane(rule, 'notes')
  assert.equal(rule.length, 16)
  assert.equal(rule.accentLength, 6)
  assert.equal(rule.grid[9].pitch, 7)
  assert.equal(rule.grid[9].accent, 100)
  repeat.doubleLane(rule, 'notes')
  repeat.doubleLane(rule, 'notes')
  assert.equal(rule.length, limits.repeatSteps)
})

test('drawing cells use normal value entry, rollback and one undo per gesture', () => {
  const { p, rule } = split()
  const s = new Session(p)
  const m = s.byId.get(rule.id)
  const pitch = repeat.cell(s, m, 1, 'pitch')

  pitch.begin()
  pitch.set(-5)
  pitch.set(-19.75)
  assert.equal(m.grid[1].pitch, -20)
  pitch.end(true)
  assert.equal(s.pending, null)
  assert.deepEqual(s.p, p)
  assert.equal(s.state.past.length, 0)

  pitch.begin()
  pitch.set(-13)
  pitch.set(2000)
  pitch.end()
  assert.equal(m.grid[1].pitch, limits.repeatShift)
  assert.equal(s.state.past.length, 1)
  pitch.reset()
  assert.equal(m.grid[1].pitch, 0)
  s.undo()
  assert.equal(s.byId.get(m.id).grid[1].pitch, limits.repeatShift)

  // controls belonging to an old comparison or a replaced patch must detach.
  pitch.set(7)
  s.undo()
  assert.deepEqual(s.p, p)
  assert.equal(s.pending, null)
})

test('a late join cannot stitch two partial performances into one set of pitches', () => {
  const { rule } = split()
  const passes = new Map()
  const hear = (hit) => repeat.hear(passes, rule, hit)
  const take = () => repeat.capture(rule, passes.get(rule.id))
  hear({ step: 0, key: 50, root: 50, frame: 0 })
  hear({ type: 'cycle', opens: false, seals: false })
  hear({ step: 1, key: 64, root: 57, frame: 6000 })
  assert.match(take().reason, /complete/)

  hear({ type: 'cycle', opens: true, seals: false })
  hear({ step: 0, key: 52, root: 52, frame: 24000 })
  hear({ step: 1, key: 66, root: 59, frame: 30000 })
  hear({ type: 'cycle', opens: true, seals: true })
  hear({ step: 0, key: 54, root: 54, frame: 48000 })
  assert.deepEqual(take(), { root: 52, offsets: [0, 14, null, null] })
})

test('an incomplete pass cannot overwrite a different rhythm or discard a chord tone', () => {
  const { rule } = split()
  const passes = new Map()
  const play = (step, key, frame) => repeat.hear(passes, rule, { step, key, frame, root: 40 })
  const take = () => repeat.capture(rule, passes.get(rule.id))
  play(0, 40, 0)
  play(1, 47, 6000)
  assert.deepEqual(take().offsets, [0, 7, null, null])
  play(1, 52, 6000)
  assert.match(take().reason, /one note/)

  play(0, 40, 24000)
  play(1, 43, 30000)
  play(0, 45, 48000)
  assert.deepEqual(take().offsets, [0, 3, null, null])

  rule.grid[1].action = 'tie'
  assert.match(take().reason, /complete/)
  rule.grid[2].action = 'hit'
  play(2, 49, 60000)
  assert.match(take().reason, /complete/)
  play(0, 25, 72000)
  play(2, 120, 84000)
  assert.match(take().reason, /range/)
})

test('a repeating attack leaves the body meter on its own key, velocity and age', () => {
  const { p, rule, core, wire } = split()
  route(p, 'velocity', core.amp, 'level', 8)
  route(p, 'velocity', wire.amp, 'level', 8)
  rule.grid[1].accent = 50
  const { message, run } = performance(p)
  message({ type: 'on', key: 41, v: 106, id: 'a' })
  const info = run(6480)
  const body = info.timing[core.id]
  const attack = info.timing[wire.id]
  assert.equal(body.age, 135)
  assert.equal(attack.age, 10)
  assert.equal(body.pitch, 41)
  assert.equal(attack.pitch, 48)
  const level = fields.amp.indexOf('level')
  assert.equal(info.controls[core.amp.id][level], core.amp.level + (8 * 106) / 127)
  assert.equal(info.controls[wire.amp.id][level], wire.amp.level + (8 * 53) / 127)
})

test('a repeat tap follows its attack through a tie and leaves the played part out', () => {
  const { p, rule, wire } = split()
  rule.grid[2].action = 'tie'
  const hear = (where) => {
    const player = performance(p)
    player.message({ type: 'listen', id: rule.id, ...where })
    player.message({ type: 'on', id: 'bass', key: 48, v: 90 })
    const samples = new Float32Array(24000)
    player.render(samples, samples.slice())
    return samples
  }

  const repeated = hear({})
  assert.deepEqual(repeated, hear({ id: wire.id }))
  const first = hear({ band: 'step', index: 0 })
  const second = hear({ band: 'step', index: 1 })
  assert.ok(first.slice(0, 6000).some(Boolean))
  assert.ok(!second.slice(0, 6000).some(Boolean))
  assert.ok(second.slice(12000).some(Boolean))
  for (let i = 0; i < repeated.length; i++) {
    assert.ok(Math.abs(first[i] + second[i] - repeated[i]) < 1e-6)
  }
})

test('audition a played hit at its final pitch and velocity without advancing the rule', () => {
  const { p, core, wire, rule } = split()
  const weight = addMod(p, 'macro', 'Weight', { value: 90 })
  route(p, weight, wire.amp, 'pan', 100)
  repeat.hold(rule.grid[1], weight.id, 0.24)
  const player = performance(p)
  const { message, run, notes } = player
  const preview = {
    type: 'on',
    id: 'test',
    key: 55,
    v: 49,
    preview: rule.id,
    repeatStep: 2,
    whenIdle: true
  }
  for (const repeatStep of [3, 4, 5, 65536]) {
    message({ ...preview, repeatStep })
    assert.equal(run(400).count, 0)
  }

  message(preview)
  const hit = run(600)
  assert.equal(hit.count, 1)
  assert.equal(hit.timing[wire.id].pitch, 55)
  assert.equal(hit.velocity, 49)
  assert.equal(hit.controls[wire.amp.id][fields.amp.indexOf('pan')], 24)
  assert.equal(hit.timing[core.id], undefined)
  assert.equal(notes.length, 0)
  message({ type: 'off', id: 'test', cut: true })
  assert.equal(run(24000).count, 0)

  message({ type: 'on', id: 'bass', key: 36, v: 108 })
  run(240)
  message(preview)
  const live = run(6000)
  assert.equal(live.timing[core.id].age, 130)
  assert.deepEqual(notes.map((n) => n.key), [36, 43])
})

test('a test key drives Repeat privately and yields the first attack to the player', () => {
  const { p, core, wire } = split()
  const { message, run, notes } = performance(p)
  message({ type: 'on', id: 'probe', key: 55, v: 110, whenIdle: true })
  const trial = run(6830)
  assert.equal(trial.timing[core.id].pitch, 55)
  assert.equal(trial.timing[wire.id].pitch, 62)
  assert.deepEqual(notes, [])

  message({ type: 'on', id: 'player', key: 48, v: 98 })
  const first = run(1200)
  assert.equal(first.count, 2)
  assert.equal(first.timing[core.id].pitch, 48)
  assert.equal(first.timing[wire.id].pitch, 48)
  message({ type: 'off', id: 'probe', cut: true })
  run(5200)
  assert.deepEqual(
    notes.map((n) => n.key),
    [48, 55]
  )
})

test('the player can take over a replayed chord before releasing the listen gesture', () => {
  const { p, rule } = split()
  const { message, run, notes } = performance(p)
  for (const key of [55, 62]) {
    message({
      type: 'on',
      id: 'probe' + key,
      key,
      v: 94,
      preview: rule.id,
      repeatStep: 2,
      whenIdle: true
    })
  }
  assert.equal(run(1000).count, 2)
  assert.equal(notes.length, 0)
  message({ type: 'on', id: 'player', key: 41, v: 80 })
  assert.equal(run(1400).count, 2)
  assert.deepEqual(
    notes.map((n) => n.key),
    [41]
  )
})

test('a roll preview keeps the chosen stroke and its played interval from the pad root', () => {
  const p = build('Wood', 'Drum')
  const pad = addPad(p, 'Shell', 38)
  pad.note = 62
  const head = addPart(p, 'osc', 'Head', pad.id)
  const rule = addMod(p, 'repeat', 'Roll', { length: 2 })
  head.rule = rule.id
  rule.grid[1].pitch = -5
  const player = performance(p)
  const note = { type: 'on', pad: pad.id, id: 'preview', key: 57, v: 120, alt: true }
  player.message({ ...note, preview: rule.id, repeatStep: 2, whenIdle: true })
  const info = player.run(1200)
  assert.equal(info.scope, pad.id + 'B')
  assert.equal(info.timing[head.id].pitch, 57)
  assert.equal(player.notes.length, 0)
})

test('Finger pressure and tuning reach a sounding repeat and its next transposed attack', () => {
  const { p, core, wire } = split()
  for (const part of [core, wire]) route(p, 'pressure', part.amp, 'pan', 80)
  const { message, run, notes } = performance(p)
  message({ type: 'on', key: 41, v: 106, id: 'a' })
  run(240)
  message({ type: 'keyPressure', id: 'a', value: 0.75 })
  message({ type: 'keyTuning', id: 'a', value: -1.25 })
  const pan = fields.amp.indexOf('pan')
  for (const [n, pitch] of [[240, 41], [6000, 48]]) {
    const info = run(n)
    assert.equal(info.timing[core.id].pitch, 39.75)
    assert.equal(info.timing[wire.id].pitch, pitch - 1.25)
    for (const part of [core, wire]) assert.equal(info.controls[part.amp.id][pan], 60)
  }
  assert.deepEqual(notes.map((note) => note.key), [41, 48])
})

test('returned notes replace only one rule while accents follow the held chord', () => {
  const p = library.get('relay').open().patch
  const rule = p.mods.find((m) => m.kind === 'repeat')
  const core = p.parts.find((b) => !b.rule)
  const wire = p.parts.find((b) => b.rule)
  p.seq.bpm = 120
  rule.channel = 2
  const { message, run, notes } = performance(p)
  const midi = midiPort('track', {
    press: (id, key, v, channel) => message({ type: 'on', id, key, v, channel }),
    keySustain: (id) => message({ type: 'keySustain', id }),
    release: (id) => message({ type: 'off', id })
  })
  midi(0x90, 36, 98)
  midi(0x90, 43, 96)
  let info = run(7450)
  assert.equal(info.timing[wire.id], undefined)
  assert.equal(info.timing[core.id].pitch, 43)
  assert.equal(info.steps[rule.id], 1)
  midi(0x91, 55, 76)
  info = run(4300)
  const arrived = notes.shift()
  assert.equal(arrived.type, 'strike')
  assert.equal(arrived.rule, rule.id)
  assert.equal(arrived.channel, 2)
  assert.equal(arrived.v, 76)
  assert.equal(arrived.key, 55)
  assert.equal(info.timing[wire.id].pitch, 55)
  assert.equal(info.timing[core.id].pitch, 43)
  assert.equal(info.steps[rule.id], 1)

  midi(0xb1, 64, 127)
  midi(0x81, 55, 0)
  info = run(7800)
  assert.equal(info.steps[rule.id], 3)
  assert.equal(info.x[rule.id], rule.grid[3].accent / 127)
  assert.equal(info.timing[wire.id].gate, null)
  assert.equal(notes.length, 0)
  midi(0xb1, 64, 0)
  info = run(5)
  assert.ok(info.timing[wire.id].gate > 240)
  message({ type: 'panel', changes: [{ id: rule.id, key: 'channel', value: 0 }] })
  info = run(100)
  assert.equal(info.steps[rule.id], 3)
  run(6600)
  assert.equal(notes.length, 1)
  assert.equal(notes[0].step, 4)
})

test('a printed Roll in Ghosts plays one stroke with its own velocity and no feedback', () => {
  const p = library.get('ghosts').open().patch
  const rule = p.mods.find((m) => m.kind === 'repeat')
  rule.channel = 16
  const { message, run, notes } = performance(p)
  message({ type: 'on', channel: 16, key: 32, id: 'roll', v: 94 })
  const info = run(310)
  assert.equal(info.count, 1)
  assert.equal(info.velocity, 94)
  assert.equal(notes[0].rule, rule.id)
  assert.equal(notes[0].channel, 16)
  assert.equal(info.steps[rule.id], undefined)
  message({ type: 'off', id: 'roll' })
  run(17000)
  assert.deepEqual(
    notes.map((n) => n.type),
    ['strike']
  )
  message({ type: 'on', channel: 1, key: 32, id: 'held', v: 98 })
  const motion = run(8400)
  assert.ok(motion.steps[rule.id] > 0)
  assert.equal(notes.filter((n) => n.type === 'generated').length, 0)
})

test('join catches a loose entry once and keeps the next tied gate on the beat', () => {
  const { p, rule } = split()
  rule.clock = defs.repeat.clock.options.indexOf('Join')
  rule.grid[2].action = 'tie'
  rule.grid[3].action = 'hit'
  for (const late of [-129, 0, 121]) {
    const { message, run, notes, ends } = performance(p)
    message({ type: 'transport', playing: true, bpm: 120, beat: 0.25 + late / 24000 })
    message({ type: 'on', id: 'wire', key: 58, v: 91 })
    const first = run(5)
    assert.equal(first.steps[rule.id], 1)
    assert.equal(first.accents[rule.id], 1)
    run(12300)
    assert.deepEqual(
      notes.map((n) => [n.frame, n.key, n.step]),
      [
        [0, 65, 1],
        [12000 - late, 58, 3]
      ]
    )
    assert.equal(ends[0].frame, 10200 - late)
    message({ type: 'transport', playing: true, bpm: 120, beat: 9.73 })
    run(479)
    assert.equal(notes.length, 2)
    run(3)
    assert.equal(notes[2].frame, 12785)
  }
})

test('reported attacks carry distinct gates and beat durations through a tempo change', () => {
  const { p, rule } = split()
  rule.grid[1].action = 'tie'
  rule.grid[1].gate = 50
  const { message, run, notes, ends } = performance(p)
  message({ type: 'on', id: 'low', key: 36, v: 93 })
  message({ type: 'on', id: 'high', key: 43, v: 80 })
  run(3001)
  message({ type: 'off', id: 'low' })
  run(4499)
  message({ type: 'transport', playing: true, bpm: 60, beat: 0.3125 })
  run(3001)
  assert.equal(notes.length, 2)
  assert.notEqual(notes[0].gate, notes[1].gate)
  assert.deepEqual(
    ends.map((e) => [e.rule, e.gate, e.frame]),
    [
      [rule.id, notes[0].gate, 3001],
      [rule.id, notes[1].gate, 10500]
    ]
  )
  assert.ok(Math.abs(ends[1].beat - 0.375) < 1e-10)
})

test('the recent arrivals on one channel stay separate from a captured cycle', () => {
  const { rule } = split()
  rule.channel = 3
  const passes = new Map()
  const hear = (n) => repeat.hear(passes, rule, n)
  const pass = () => passes.get(rule.id)
  const incoming = (key, channel) => hear({ type: 'strike', key, channel })
  for (const step of [0, 1]) hear({ step, frame: step, key: 48 + step, root: 48 })
  const kept = repeat.capture(rule, pass())
  assert.deepEqual(kept.offsets, [0, 1, null, null])

  for (let i = 0; i < 32; i++) incoming(i, 3)
  incoming(110, 2)
  assert.deepEqual(
    pass().incoming.map((n) => n.key),
    [31, 30, 29, 28, 27, 26, 25, 24]
  )
  rule.channel = 6
  incoming(109, 6)
  assert.deepEqual(
    pass().incoming.map((n) => n.key),
    [109]
  )
  assert.deepEqual(repeat.capture(rule, pass()), kept)

  rule.playback = 0
  hear({ step: 0, frame: 3, key: 56, root: 48 })
  incoming(108, 6)
  assert.equal(pass().incoming, null)
  assert.deepEqual(repeat.capture(rule, pass()), kept)
})

test('the reserved channel cannot leak extra notes into the steps or change their sound', () => {
  const p = library.get('relay').open().patch
  const rule = p.mods.find((m) => m.kind === 'repeat')
  rule.channel = 2
  rule.playback = 0
  const play = (withReturn) => {
    const { message, render, notes } = performance(p)
    const output = new Float32Array(49000)
    const extra = (event) => {
      if (withReturn) message(event)
    }
    let frame = 0
    function until(to) {
      const dest = output.subarray(frame, to)
      render(dest, new Float32Array(dest.length))
      frame = to
    }
    for (const key of [36, 43]) message({ type: 'on', channel: 1, id: String(key), key, v: 92 })
    for (const [i, start] of [67, 11539, 23110, 37563].entries()) {
      until(start)
      const id = 'edit' + i
      extra({ type: 'on', id, key: 72 - i, v: 88, channel: 2 })
      until(start + 4147)
      extra({ type: 'off', id })
    }
    until(output.length)
    return { output, notes }
  }
  assert.deepEqual(play(true), play(false))
  rule.on = 0
  assert.deepEqual(play(true), play(false))
})

test('a parked pattern keeps its phase without resampling the returned sound', () => {
  const p = library.get('shuttle').open().patch
  const rule = p.mods.find((m) => m.kind === 'repeat')
  rule.channel = 3
  rule.playback = 1
  function listen(hold, gate) {
    rule.grid[0].gate = gate
    const { message, render, notes, info } = performance(p)
    const output = new Float32Array(41100)
    let at = 0
    const until = (time) => {
      const samples = output.subarray(at, time)
      render(samples, new Float32Array(samples.length))
      at = time
    }
    message({ type: 'on', id: 'take', key: 57, channel: 3, v: 103 })
    until(913)
    if (hold) message({ type: 'on', id: 'chord', key: 45, channel: 1, v: 90 })
    until(8238)
    message({ type: 'off', id: 'take' })
    until(11069)
    message({ type: 'on', id: 'reply', key: 59, channel: 3, v: 103 })
    until(23519)
    if (hold) {
      assert.equal(info().steps[rule.id], 3)
      message({ type: 'off', id: 'chord' })
    }
    until(25601)
    message({ type: 'off', id: 'reply' })
    until(output.length)
    assert.deepEqual(
      notes.map((note) => note.key),
      [57, 59]
    )
    return output
  }

  const alone = listen(false, 64)
  assert.ok(alone.some((n) => Math.abs(n) > 0.01))
  assert.ok(alone.every(Number.isFinite))
  for (const gate of [25, 64, 98]) {
    const played = listen(true, gate)
    assert.equal(
      played.findIndex((n, i) => n !== alone[i]),
      -1
    )
  }
})

test('a held chord can still move a returned note through an accent or its depth', () => {
  for (const via of [false, true]) {
    const { p, core, wire, rule } = split()
    core.rule = rule.id
    rule.channel = 3
    rule.playback = 1
    route(p, via ? 'velocity' : rule, wire.amp, 'level', -6, via ? rule : '')

    const { message, run, notes } = performance(p)
    message({ type: 'on', id: 'midi', key: 65, v: 127, channel: 3 })
    run(17)
    message({ type: 'on', id: 'chord', key: 43, v: 91, channel: 1 })
    const level = fields.amp.indexOf('level')
    const at = (n) => run(n).controls[wire.amp.id][level]
    assert.equal(at(6000), wire.amp.level - 6 * (100 / 127))
    assert.equal(at(1), wire.amp.level - 6 * (49 / 127))
    assert.equal(notes.length, 1)
    message({ type: 'off', id: 'chord' })
    assert.equal(at(1), wire.amp.level)
  }
})

test('only the receiving stroke starts the borrowed figure or sends it to capture', () => {
  const source = library.get('relay').open().patch
  const before = library.get('kit').open().patch
  const rim = before.pads.find((pad) => pad.name === 'Rim')
  const s = new Session(before)
  s.select(rim.id, 'B')
  const part = s.pasteParts(copyParts(source, source.parts.slice(1)))

  function strike(patch, alt) {
    const p = performance(patch)
    p.message({ type: 'on', id: 'key', key: rim.key, pad: rim.id, v: alt ? 70 : 110, alt })
    const left = new Float32Array(48000),
      right = left.slice()
    p.render(left, right)
    return { left, right, notes: p.notes.filter((n) => n.rule === part.rule) }
  }
  const stick = strike(before, false)
  const after = strike(s.p, false)
  assert.equal(after.notes.length, 0)
  assert.deepEqual(after, stick)

  const tick = strike(s.p, true)
  assert.ok(tick.notes.length > 1)
  assert.ok(tick.notes.every((n) => n.alt))
  assert.notDeepEqual(tick.left, strike(before, true).left)
})

test('a running roll follows the union of its layers on each stroke', () => {
  for (const rebuild of [false, true]) {
    const p = library.get('emptyKit').open().patch
    const pad = p.pads[0].id
    const rule = addMod(p, 'repeat', 'Roll', { length: 4, order: 0 })
    const click = addPart(p, 'osc', 'Click', pad)
    const body = addPart(p, 'osc', 'Body', pad)
    click.rule = body.rule = rule.id
    p.seq.bpm = 120
    for (const step of rule.grid) {
      step.action = 'hit'
      step.gate = 90
    }

    const { message, run, notes, ends } = performance(p)
    function power(part, stroke, value) {
      const scope = pad + stroke
      const local = (p.local[scope] ||= {})
      local[part.id + '.on'] = value
      if (rebuild) message({ type: 'program', patch: p, restart: false })
      else message({ type: 'panel', changes: [{ id: part.id, key: 'on', value, scope }] })
    }
    const generated = () => notes.filter((n) => n.rule === rule.id)
    for (const alt of [false, true])
      message({ type: 'on', pad, key: 41, id: alt ? 'rim' : 'head', v: 90, alt })
    run(180)
    const [head, rim] = generated()
    assert.deepEqual([head.alt, rim.alt], [false, true])

    power(click, 'B', 0)
    run(50)
    assert.equal(ends.length, 0)
    power(body, 'B', 0)
    run(5950)
    assert.deepEqual(
      ends.map((n) => [n.id, n.frame]),
      [
        [rim.id, 230],
        [head.id, 5400]
      ]
    )
    assert.equal(generated().length, 3)
    assert.equal(generated()[2].frame, 6000)
    assert.equal(generated()[2].alt, false)

    power(click, 'A', 0)
    power(body, 'A', 0)
    run(7000)
    assert.equal(generated().length, 3)
    assert.equal(ends.at(-1).frame, 6180)
    power(body, 'B', 1)
    run(25)
    const last = generated().at(-1)
    assert.deepEqual([last.alt, last.step, last.frame], [true, 0, 13180])
  }
})

test('a silent stroke on a private return cannot trigger the pad or the steps', () => {
  const p = library.get('emptyKit').open().patch
  const pad = p.pads[0].id
  const rule = addMod(p, 'repeat', 'Roll', { channel: 4, playback: 1 })
  const layer = addPart(p, 'osc', 'Rim', pad)
  layer.rule = rule.id
  layer.on = 0
  p.local[pad + 'B'] = { [layer.id + '.on']: 1 }
  const { message, run, notes } = performance(p)
  message({ type: 'on', key: 41, id: 'head', v: 115, channel: 4 })
  assert.equal(run(128).count, 0)
  assert.equal(notes.length, 0)

  message({ type: 'on', key: 41, id: 'rim', v: 64, channel: 4 })
  assert.equal(run(128).count, 1)
  assert.deepEqual(
    notes.map((n) => [n.rule, n.alt, n.v]),
    [[rule.id, true, 64]]
  )
})

test('key choices move between hits, leaving silent columns and accents in place', () => {
  const { rule } = split()
  const grid = rule.grid
  grid[2].pick = 'last'
  grid[3].pick = -1
  repeat.pick(grid, rule.length, 3, 0, 2)
  repeat.pick(grid, rule.length, 1, 1, undefined)
  const accents = grid.map((row) => row.accent)
  const picks = () => grid.slice(0, 4).map((row) => row.pick)

  assert.deepEqual(picks(), [2, undefined, 'last', -1])
  repeat.rotate(grid, repeat.lane(rule, 'picks'), -1)
  assert.deepEqual(picks(), [undefined, 2, 'last', -1])
  assert.ok(!Object.hasOwn(grid[0], 'pick'))
  repeat.rotate(grid, repeat.lane(rule, 'notes'), 1)
  assert.deepEqual(picks(), [-1, undefined, 2, 'last'])
  assert.deepEqual(
    grid.map((row) => row.accent),
    accents
  )

  grid[5].pick = 'all'
  repeat.doubleLane(rule, 'notes')
  assert.deepEqual(
    grid.slice(4, 8).map((row) => row.pick),
    picks()
  )
  assert.deepEqual(
    grid.map((row) => row.accent),
    accents
  )
  assert.ok(!Object.hasOwn(grid[5], 'pick'))
})

test('the held-key choice precedes transposition and survives edits and export', () => {
  const { p, rule } = split()
  rule.order = 1
  rule.grid[0].pick = -1
  rule.grid[1].pick = 1
  Object.assign(rule.grid[2], { action: 'hit', pick: 'last' })
  Object.assign(rule.grid[3], { action: 'hit', pick: 2 })
  const s = new Session(p)
  const m = s.byId.get(rule.id)
  const { notes, run, message } = performance(s.p)
  const press = (key) => message({ type: 'on', key, v: 93, id: 'k' + key })
  for (const key of [40, 59, 48]) press(key)
  run(18001)
  assert.deepEqual(
    notes.map((n) => [n.root, n.key]),
    [
      [59, 59],
      [40, 47],
      [48, 48],
      [48, 48]
    ]
  )
  const passes = new Map()
  for (const note of notes) repeat.hear(passes, m, note)
  const capture = repeat.capture(m, passes.get(m.id))
  s.edit('Keep pitches', () => repeat.imprint(m, capture))
  assert.deepEqual(
    m.grid.slice(0, 4).map((r) => r.pitch),
    [0, -12, -11, -11]
  )
  assert.ok(m.grid.every((r) => !Object.hasOwn(r, 'pick')))
  s.undo()

  const saved = media.open(media.pack(s.p)).patch
  assert.deepEqual(saved.mods[0].grid, rule.grid)
  const chord = saved.mods[0].grid
  chord[0].pick = 'all'
  message({ type: 'panel', changes: [{ id: rule.id, key: 'grid', value: chord }] })
  run(6000)
  assert.deepEqual(
    notes.slice(4).map((n) => n.key),
    [40, 59, 48]
  )
})
