'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { engine, library, renderNote } = require('./setup.cjs')
const { playback } = require('../../src/host/playback.js')
const { drawingCandidates } = require('../../src/editor/library/collection.js')
const { borrowDrawing, captureDrawing } = require('../../src/editor/model/drawings.js')
const { copy, lookup, read } = require('../../src/editor/model/patch.js')
const { forStroke } = require('../../src/editor/model/selection.js')
const { Session } = require('../../src/editor/model/session.js')

const sound = (key) => new Session(library.get(key).open().patch)
const take = (s, id) => captureDrawing(s.p, lookup(s.p, id))

test('search for matching drawings without opening instruments or reserving slots', () => {
  const entries = ['porcelain', 'palm', 'cork'].map((key) => ({
    ...library.get(key),
    open: assert.fail
  }))
  const rows = (kind) =>
    drawingCandidates(entries, kind).map((e) => [e.key, ...e.rows[0].map((m) => m.name)])
  assert.deepEqual(rows('body'), [
    ['porcelain', 'Shell'],
    ['palm', 'Head', 'Head']
  ])
  assert.deepEqual(rows('contact'), [
    ['palm', 'Contact', 'Contact'],
    ['cork', 'Knock']
  ])
})

test('borrow a shell on one stroke with the receiving pitch, sustain, touch and routing', () => {
  const s = sound('palm')
  const head = lookup(s.p, 'n9')
  s.select(s.p.parts[0].pad, 'B')
  const original = copy(s.p)
  const shell = take(sound('porcelain'), 'n9')
  const plan = borrowDrawing(s, head, shell)
  const trial = plan.hear()
  assert.equal(trial.scope, 'B')
  assert.equal(trial.parts[0].name, 'Centre')
  assert.deepEqual(s.p, original)

  assert.equal(plan.commit(), head)
  assert.deepEqual(s.p, trial.patch)
  const expected = copy(original)
  for (const key of ['modes', 'mode', 'damp', 'stretch']) {
    if (head[key] !== shell.drawing[key])
      expected.local[s.local][head.id + '.' + key] = shell.drawing[key]
  }
  assert.deepEqual(s.p, expected)
  s.undo()
  assert.deepEqual(s.p, original)
})

test('remap two hands onto a different pad or pick one hand for a voice', () => {
  const s = sound('palm')
  const centre = take(s, 'n8')
  const edge = lookup(s.p, 'n19')
  const original = copy(s.p)
  s.select(s.p.parts[1].pad)
  const transfer = borrowDrawing(s, edge, centre)
  const heard = transfer.hear()
  transfer.commit()
  assert.deepEqual(heard.patch, s.p)
  assert.deepEqual(edge.contacts, centre.drawing.contacts)
  const heel = forStroke(centre, 'B')
  assert.deepEqual(read(s.p, edge, 'contacts', s.pad + 'B'), heel.drawing.contacts)
  edge.contacts[0].at += 0.1
  assert.deepEqual(centre.drawing.contacts, lookup(s.p, 'n8').contacts)
  s.undo()
  assert.deepEqual(s.p, original)

  const voice = sound('cork')
  const knock = lookup(voice.p, 'n3')
  const old = copy(voice.p)
  assert.throws(() => borrowDrawing(voice, knock, centre), /stroke/)
  borrowDrawing(voice, knock, heel).commit()
  lookup(old, knock.id).contacts = heel.drawing.contacts
  assert.deepEqual(voice.p, old)
})

test('a shared drawing replaces both strokes and leaves local performance settings alone', () => {
  const s = sound('palm')
  const head = lookup(s.p, 'n9')
  const local = s.pad + 'B'
  const before = copy(s.p.local[local])
  const shell = take(sound('porcelain'), 'n9')
  borrowDrawing(s, head, shell).commit()
  assert.equal(read(s.p, head, 'damp', local), shell.drawing.damp)
  delete before[head.id + '.damp']
  assert.deepEqual(s.p.local[local], before)
})

test('borrow just the ring times, leaving pitches and levels independent', () => {
  const s = sound('palm')
  const head = lookup(s.p, 'n9')
  const shell = take(sound('porcelain'), 'n9')
  const before = copy(head)
  const ring = borrowDrawing(s, head, shell, 'Ring')
  const { patch } = ring.hear()
  ring.commit()
  assert.deepEqual(s.p, patch)
  assert.deepEqual(head, {
    ...before,
    damp: shell.drawing.damp,
    modes: { ...before.modes, lengths: shell.drawing.modes.lengths }
  })
  assert.ok(borrowDrawing(s, head, shell, 'Ring').current)
  const levels = copy(head.modes.levels)
  borrowDrawing(s, head, shell, 'Tune').commit()
  assert.equal(head.mode, shell.drawing.mode)
  assert.deepEqual(head.modes.levels, levels)
  assert.deepEqual(head.modes.cents, shell.drawing.modes.cents)
  borrowDrawing(s, head, shell, 'Level').commit()
  assert.deepEqual(head.modes, shell.drawing.modes)
})

test('fit the same hand to two different lengths and play the edit as heard', () => {
  const s = sound('palm')
  const hand = lookup(s.p, 'n8')
  const original = copy(s.p)
  const pattern = take(sound('cork'), 'n3')
  const fit = borrowDrawing(s, hand, pattern, 'Fit time')
  const { patch } = fit.hear()
  const hit = (p, alt) => renderNote(p, { keys: [48], pad: s.pad, alt, frames: 4096 })
  const end = (rows) => Math.max(...rows.map((p) => p.at + p.rise + p.decay))
  fit.commit()
  for (const side of ['A', 'B']) {
    const contacts = (p) => read(p, lookup(p, hand.id), 'contacts', s.pad + side)
    const newer = contacts(s.p)
    assert.equal(newer.length, pattern.drawing.contacts.length)
    assert.ok(Math.abs(end(newer) - end(contacts(original))) < 1e-6)
    const edited = hit(s.p, side === 'B')
    assert.notDeepEqual(edited, hit(original, side === 'B'))
    assert.deepEqual(edited, hit(patch, side === 'B'))
  }
  s.undo()
  assert.deepEqual(s.p, original)
})

test('borrow timing, accents or both across instruments without moving the receiving notes', () => {
  const s = sound('ghosts')
  const hands = s.p.mods.find((m) => m.kind === 'repeat')
  const taps = take(sound('rill'), 'n51')
  const original = copy(s.p)
  const before = lookup(original, hands.id)
  const plan = (option) => borrowDrawing(s, hands, taps, option)
  const heard = (option) => lookup(plan(option).hear().patch, hands.id)
  const timing = heard('Rhythm')
  const levels = heard('Accents')
  const both = plan('Both')
  const trial = both.hear()
  const result = lookup(trial.patch, hands.id)
  assert.equal(trial.player.name, 'Roll')
  assert.equal(trial.pad.id, trial.player.pad)
  assert.notEqual(trial.pad.id, s.pad)
  assert.equal(result.division, before.division)
  assert.equal(result.swing, taps.drawing.swing)
  assert.equal(result.accentLength, 5)
  assert.equal(timing.accentLength, 8)
  assert.equal(levels.swing, before.swing)
  for (const [i, row] of result.grid.entries()) {
    const old = before.grid[i]
    const { gate, action } = i < 8 ? taps.drawing.grid[i] : old
    const accent = i < 5 ? taps.drawing.grid[i].accent : old.accent
    assert.deepEqual(timing.grid[i], { ...old, gate, action })
    assert.deepEqual(levels.grid[i], { ...old, accent })
    assert.deepEqual(row, { ...old, gate, action, accent })
  }
  assert.deepEqual(s.p, original)
  both.commit()
  assert.deepEqual(s.p, trial.patch)
  s.undo()
  assert.deepEqual(s.p, original)
})

test('separate an inherited accent count when a borrowed lane has a different length', () => {
  const s = sound('tabletop')
  const p = sound('parallax')
  const roll = lookup(s.p, 'n5')
  const climb = lookup(p.p, 'n5')
  const notes = borrowDrawing(s, roll, take(p, climb.id), 'Rhythm')
  const levels = borrowDrawing(p, climb, take(s, roll.id), 'Accents')
  for (const plan of [notes, levels]) {
    const rule = lookup(plan.hear().patch, 'n5')
    assert.equal(rule.length, 7)
    assert.equal(rule.accentLength, 8)
  }
  assert.equal(roll.accentLength, 0)
})

test('change a rhythm under a held key and cancel while notes and accents keep advancing', async () => {
  const s = sound('ghosts')
  const hands = s.p.mods.find((m) => m.kind === 'repeat')
  const taps = take(sound('rill'), 'n51')
  const trial = borrowDrawing(s, hands, taps, 'Both').hear()
  const player = engine(48000)
  const audio = playback({ started: true }, {})
  const sent = []
  audio.attach((m) => {
    if (m.type === 'program' || m.type === 'panel') sent.push(m)
    player.message(m)
  })
  audio.program(s.p)
  await audio.hit({ key: trial.pad.key, pad: trial.pad.id, v: 103, id: 'held' })
  function advance(n) {
    player.render(new Float32Array(n), new Float32Array(n))
    const { steps, accents } = player.info()
    return [steps[hands.id], accents[hands.id]]
  }
  const step = Math.round((48000 * 60) / s.p.seq.bpm / 8)
  assert.deepEqual(advance(Math.floor(step / 2)), [0, 0])
  audio.audition(trial.patch, trial)
  assert.deepEqual(advance(6 * step), [6, 1])
  audio.audition(null)
  assert.deepEqual(advance(step), [7, 7])
  assert.deepEqual(
    sent.map((m) => m.type),
    ['program', 'panel', 'panel']
  )
  assert.deepEqual(sent[1].restore, sent[2].changes)
  assert.deepEqual(sent[2].changes.find((c) => c.key === 'grid').value, hands.grid)
})
